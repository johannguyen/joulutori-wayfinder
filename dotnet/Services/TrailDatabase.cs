using Npgsql;

namespace Wayfinder.Services;

public sealed class TrailDatabase : IAsyncDisposable
{
    internal NpgsqlDataSource? Source { get; }

    public TrailDatabase(IConfiguration config)
    {
        var value = config["TRAIL_DB_URL"];
        if (string.IsNullOrWhiteSpace(value)) return;
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri)
            || uri.Scheme is not ("postgres" or "postgresql") || string.IsNullOrEmpty(uri.Host)
            || uri.AbsolutePath.Length < 2)
            throw new InvalidOperationException("TRAIL_DB_URL must be a PostgreSQL URI including the database name.");
        var credentials = uri.UserInfo.Split(':', 2);
        var settings = new NpgsqlConnectionStringBuilder
        {
            Host = uri.Host.Trim('[', ']'),
            Port = uri.Port == -1 ? 5432 : uri.Port,
            Database = Uri.UnescapeDataString(uri.AbsolutePath[1..]),
            Username = Uri.UnescapeDataString(credentials[0]),
            Password = credentials.Length == 2 ? Uri.UnescapeDataString(credentials[1]) : null,
            Pooling = true,
            MaxPoolSize = 32,
            Timeout = 2,
            CommandTimeout = 3,
            CancellationTimeout = 700,
            ApplicationName = "joulutori-wayfinder-dotnet",
        };
        var parameters = Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(uri.Query);
        if (parameters.TryGetValue("sslmode", out var sslMode))
        {
            if (!Enum.TryParse<SslMode>(sslMode.ToString().Replace("-", ""), true, out var ssl) || !Enum.IsDefined(ssl))
                throw new InvalidOperationException("TRAIL_DB_URL has an invalid sslmode.");
            settings.SslMode = ssl;
        }
        Source = NpgsqlDataSource.Create(settings.ConnectionString);
    }

    public ValueTask DisposeAsync() => Source?.DisposeAsync() ?? ValueTask.CompletedTask;
}

