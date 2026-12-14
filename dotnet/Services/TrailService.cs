using System.Data;
using System.Diagnostics;
using System.Text.Json;
using Npgsql;
using NpgsqlTypes;
using Wayfinder.Models;

namespace Wayfinder.Services;

public sealed class TrailService(TrailDatabase database, TrailPlanner planner, ILogger<TrailService> log)
{
    internal static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        NumberHandling = System.Text.Json.Serialization.JsonNumberHandling.Strict,
    };
    private static readonly TrailResult Unavailable = Error(503,
        "Trail is temporarily unavailable. Try again shortly.");
    private static readonly TrailResult Busy = Error(429, "Paths are busy. Try again shortly.");

    internal async Task<TrailResult> Execute(string action, string browser, JsonElement input, CancellationToken stopping)
    {
        if (database.Source is not { } source) return Unavailable;
        // The slow upstream read is single-flight, before acquiring the narrow write lock.
        var camera = action is "start" or "scan" ? await planner.Camera(stopping) : null;
        try
        {
            using var acquire = CancellationTokenSource.CreateLinkedTokenSource(stopping);
            acquire.CancelAfter(TimeSpan.FromMilliseconds(440));
            await using var connection = await source.OpenConnectionAsync(acquire.Token);
            await using var transaction = await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, acquire.Token);
            var raw = input.GetRawText();
            // Deny non-owners without competing for the shared admission lock.
            if (action == "leave")
            {
                using var gate = await Call(connection, transaction, false, action, browser, raw, null, stopping);
                if (gate.RootElement.GetProperty("status").GetInt32() != 0)
                    return Unwrap(gate.RootElement);
            }
            if (action != "resume" && !await TryLock(connection, transaction, acquire.Token))
                return Error(503, "Route assignments are busy. Try again shortly.");

            using var prepared = await Call(connection, transaction, false, action, browser, raw, null, stopping);
            var outcome = prepared.RootElement;
            if (outcome.GetProperty("status").GetInt32() != 0)
                return Unwrap(outcome);

            TrailPlan? plan = null;
            if (action == "start" || outcome.TryGetProperty("point", out _))
            {
                var context = outcome.TryGetProperty("context", out var contextValue)
                    ? contextValue.Deserialize<TrailContext>(JsonOptions) : null;
                string? start = null;
                string? to = null;
                if (action == "start" && input.TryGetProperty("start", out var origin) && origin.ValueKind == JsonValueKind.String)
                    start = origin.GetString();
                if (outcome.TryGetProperty("point", out var pointElement) && pointElement.Deserialize<TrailPoint>(JsonOptions) is { } point)
                    (start, to) = (point.Start, point.To);

                var planned = planner.Plan(start, to, context, camera);
                if (planned.Plan is null)
                    return planned.Status switch { 400 => Error(400, "Unrecognized routing point."), 429 => Busy, _ => Unavailable };
                plan = planned.Plan;
            }
            stopping.ThrowIfCancellationRequested();
            using var applied = await Call(connection, transaction, true, action, browser, raw, plan, stopping);
            var result = Unwrap(applied.RootElement);
            // Any application error must not persist a partial mutation.
            if (result.Status is >= 200 and < 300)
                await transaction.CommitAsync(stopping);
            return result;
        }
        catch (OperationCanceledException) when (!stopping.IsCancellationRequested)
        {
            return Unavailable;
        }
        catch (Exception ex) when (ex is NpgsqlException or TimeoutException or JsonException)
        {
            log.LogWarning("Trail operation unavailable: {Kind}", ex is PostgresException pg ? pg.SqlState : ex.GetType().Name);
            return Unavailable;
        }
    }

    private static async Task<bool> TryLock(NpgsqlConnection connection, NpgsqlTransaction transaction, CancellationToken wait)
    {
        await using var query = new NpgsqlCommand("SELECT pg_try_advisory_xact_lock(37681073)", connection, transaction);
        var started = Stopwatch.GetTimestamp();
        for (var attempt = 0; attempt < 4; attempt++)
        {
            if (await query.ExecuteScalarAsync(wait) is true) return true;
            if (attempt < 3 && Stopwatch.GetElapsedTime(started).TotalMilliseconds < 300)
                await Task.Delay(Random.Shared.Next(35, 91), wait);
            else break;
        }
        return false;
    }

    private static async Task<JsonDocument> Call(NpgsqlConnection connection, NpgsqlTransaction transaction,
        bool apply, string action, string browser, string input, TrailPlan? plan, CancellationToken cancellation)
    {
        var sql = apply
            ? "SELECT trail_apply($1::text,$2::text,$3::jsonb,$4::jsonb)::text"
            : "SELECT trail_prepare($1::text,$2::text,$3::jsonb)::text";
        await using var query = new NpgsqlCommand(sql, connection, transaction);
        query.Parameters.Add(new NpgsqlParameter { NpgsqlDbType = NpgsqlDbType.Text, Value = action });
        query.Parameters.Add(new NpgsqlParameter { NpgsqlDbType = NpgsqlDbType.Text, Value = browser });
        query.Parameters.Add(new NpgsqlParameter { NpgsqlDbType = NpgsqlDbType.Jsonb, Value = input });
        if (apply)
            query.Parameters.Add(new NpgsqlParameter
            {
                NpgsqlDbType = NpgsqlDbType.Jsonb,
                Value = plan is null ? DBNull.Value : JsonSerializer.Serialize(plan, JsonOptions),
            });
        var result = await query.ExecuteScalarAsync(cancellation);
        return JsonDocument.Parse(result as string ?? throw new JsonException("Trail response was not a JSON object."));
    }

    private static TrailResult Unwrap(JsonElement element)
    {
        if (element.ValueKind != JsonValueKind.Object || !element.TryGetProperty("status", out var value)
            || !value.TryGetInt32(out var status) || status is < 200 or > 599 || !element.TryGetProperty("body", out var body))
            throw new JsonException("Unexpected trail response.");
        return new(status, body.GetRawText());
    }

    private static TrailResult Error(int status, string message) =>
        new(status, JsonSerializer.Serialize(new { error = message }, JsonOptions));
}

