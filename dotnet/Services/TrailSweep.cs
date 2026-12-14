using Npgsql;

namespace Wayfinder.Services;

public sealed class TrailSweep(TrailDatabase database, ILogger<TrailSweep> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (database.Source is not { } source) return;
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(60));
        do
        {
            try
            {
                await using var statement = source.CreateCommand("SELECT trail_sweep()");
                await statement.ExecuteScalarAsync(stoppingToken);
            }
            catch (Exception ex) when (ex is NpgsqlException or TimeoutException)
            {
                log.LogWarning("Trail sweep unavailable: {Kind}", ex is PostgresException pg ? pg.SqlState : ex.GetType().Name);
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}

