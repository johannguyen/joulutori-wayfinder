using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using Wayfinder.Services;

namespace Wayfinder.Controllers;

[ApiController]
[Route("/api/trail/gift-admin")]
[RequestSizeLimit(1024)]
public sealed class GiftAdminController(TrailDatabase database) : ControllerBase
{
    [HttpPost]
    public async Task<IActionResult> Execute([FromBody] JsonElement body, CancellationToken cancellation)
    {
        var authorization = Request.Headers.Authorization.ToString();
        var key = authorization.StartsWith("Bearer ", StringComparison.Ordinal) ? authorization[7..] : "";
        if (body.ValueKind != JsonValueKind.Object
            || !body.TryGetProperty("receipt", out var receipt) || receipt.ValueKind != JsonValueKind.String
            || receipt.GetString() is not { Length: 36 } value || !Guid.TryParseExact(value, "D", out var ticket)
            || !body.TryGetProperty("redeem", out var redeem) || redeem.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            return BadRequest(new { error = "Invalid gift QR." });
        if (database.Source is null)
            return StatusCode(503, new { error = "Gift service is unavailable." });
        try
        {
            await using var command = database.Source.CreateCommand("SELECT trail_gift_receipt($1::text,$2::boolean,$3::text)::text");
            command.Parameters.Add(new NpgsqlParameter { Value = ticket.ToString("D") });
            command.Parameters.Add(new NpgsqlParameter { Value = redeem.GetBoolean() });
            command.Parameters.Add(new NpgsqlParameter { Value = key });
            var json = (string)(await command.ExecuteScalarAsync(cancellation))!;
            using var result = JsonDocument.Parse(json);
            return result.RootElement.GetProperty("status").GetString() switch
            {
                "disabled" => StatusCode(503, new { error = "Staff redemption is not configured." }),
                "unauthorized" => Unauthorized(new { error = "Staff key required." }),
                _ => Content(json, "application/json"),
            };
        }
        catch (NpgsqlException) { return StatusCode(503, new { error = "Gift service is unavailable." }); }
    }
}
