using System.Security.Cryptography;
using System.Text.Json;
using Wayfinder.Models;

namespace Wayfinder.Services;

public sealed class TrailPlanner
{
    private readonly MarketGraph graph;
    private readonly RoutePlanner planner;
    private readonly IHttpClientFactory clients;
    private readonly TimeProvider time;
    private readonly string cameraUrl;
    private readonly Dictionary<string, TrailNode> nodes;
    private readonly TrailNode[] stalls;
    private readonly int layoutVersion;
    private readonly object cameraLock = new();
    private Task<CameraSnapshot?>? pending;
    private DateTimeOffset cachedAt = DateTimeOffset.MinValue;
    private CameraSnapshot? cached;

    public TrailPlanner(MarketGraph graph, RoutePlanner planner, IHttpClientFactory clients, TimeProvider time, IConfiguration config)
    {
        this.graph = graph;
        this.planner = planner;
        this.clients = clients;
        this.time = time;
        cameraUrl = (config["CAMERA_URL"] ?? "http://camera:7983").TrimEnd('/') + "/counts";
        var layout = JsonSerializer.Deserialize<TrailGraph>(graph.Json, TrailService.JsonOptions)
            ?? throw new InvalidDataException("Trail graph unavailable");
        nodes = layout.Nodes.ToDictionary(n => n.Id, StringComparer.Ordinal);
        stalls = layout.Nodes.Where(n => n.Kind == "stall").ToArray();
        layoutVersion = layout.LayoutVersion;
    }

    private async Task<CameraSnapshot?> ReadCamera()
    {
        CameraSnapshot? snapshot = null;
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromMilliseconds(450));
            using var request = new HttpRequestMessage(HttpMethod.Get, cameraUrl);
            request.Headers.CacheControl = new() { NoStore = true };
            using var response = await clients.CreateClient("trail-camera").SendAsync(request, timeout.Token);
            if (response.IsSuccessStatusCode)
            {
                var frame = await response.Content.ReadFromJsonAsync<CameraSnapshot>(TrailService.JsonOptions, timeout.Token);
                if (frame is { Source: "flow-mqtt", Counts: not null } &&
                    RoutePlanner.CameraAreas.All(id => frame.Counts.TryGetValue(id, out var count) && count is >= 0 and <= 10000))
                {
                    if (Fresh(frame))
                        snapshot = frame with { Counts = RoutePlanner.CameraAreas.ToDictionary(id => id, id => frame.Counts[id], StringComparer.Ordinal) };
                }
            }
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or JsonException or InvalidOperationException or UriFormatException) { }
        lock (cameraLock)
        {
            cached = snapshot;
            cachedAt = time.GetUtcNow();
            pending = null;
        }
        return snapshot;
    }

    internal Task<CameraSnapshot?> Camera(CancellationToken cancellation)
    {
        lock (cameraLock)
        {
            if (time.GetUtcNow() - cachedAt < TimeSpan.FromMilliseconds(400))
                return Task.FromResult(Fresh(cached) ? cached : null);
            // Schedule outside the lock even if a custom client could complete synchronously.
            pending ??= Task.Run(ReadCamera);
            return pending.WaitAsync(cancellation);
        }
    }

    private bool Fresh(CameraSnapshot? frame)
    {
        var now = time.GetUtcNow().ToUnixTimeMilliseconds();
        return frame is not null && frame.CapturedAtMs >= now - 8000 && frame.CapturedAtMs <= now + 1000;
    }

    private static int Limit(MarketEdge edge, CameraSnapshot? frame)
    {
        if (frame is null) return Math.Max(1, edge.Capacity / 8);
        var observed = edge.Area == "info" ? 0 : frame.Counts.GetValueOrDefault(edge.Area);
        var pressure = Math.Min(1, (double)observed / edge.Capacity);
        return Math.Max(1, (int)Math.Floor((edge.Capacity / 4) * (1 - .65 * pressure)));
    }

    internal (int Status, TrailPlan? Plan) Plan(string? start, string? to, TrailContext? context, CameraSnapshot? frame)
    {
        if (start is null || !nodes.TryGetValue(start, out var from) || (to is null && from.Kind is not ("stall" or "gate")))
            return (400, null);
        var assigned = context?.Assigned;
        if (!Fresh(frame)) frame = null;
        var limits = graph.Edges.ToDictionary(edge => edge.Id, edge => Limit(edge, frame), StringComparer.Ordinal);
        var blocked = limits.Where(kv => (assigned?.GetValueOrDefault(kv.Key) ?? 0) >= kv.Value).Select(kv => kv.Key).ToArray();
        // Keep the true counts for hard limits; the local route engine applies its 24-player soft cap.
        var forecasts = assigned?.ToDictionary(kv => kv.Key, kv => Math.Min(2000, kv.Value), StringComparer.Ordinal);
        if (to is not null)
        {
            if (to == start || !nodes.TryGetValue(to, out var dest) || dest.Kind != "stall") return (400, null);
            var (path, limited) = Route(to);
            return path is not null ? (200, MakePlan(to, path)) : (limited ? 429 : 503, null);
        }

        var choices = stalls.Where(n => n.Id != start).ToArray();
        if (choices.Length == 0) return (503, null);
        var visited = context?.Visited?.ToHashSet(StringComparer.Ordinal) ?? [];
        var unvisited = choices.Where(n => !visited.Contains(n.Id)).ToArray();
        if (unvisited.Length != 0) choices = unvisited;
        var distance = layoutVersion >= 3 ? 235 : 155;
        var distant = choices.Where(n =>
            Math.Pow(n.X - from.X, 2) + Math.Pow(n.Y - from.Y, 2) >= distance * distance).ToArray();
        if (distant.Length != 0) choices = distant;
        int Players(TrailNode node) => context?.Destinations?.GetValueOrDefault(node.Id) ?? 0;
        var fewest = choices.Min(Players);
        var candidates = choices.Where(n => Players(n) == fewest).ToList();
        TrailPlan? best = null;
        var bestRank = double.PositiveInfinity;
        var capacityLimited = false;
        for (var i = 0; i < 3 && candidates.Count > 0; i++)
        {
            var index = RandomNumberGenerator.GetInt32(candidates.Count);
            var candidate = candidates[index];
            candidates.RemoveAt(index);
            var (path, limited) = Route(candidate.Id);
            capacityLimited |= limited;
            if (path is null) continue;
            var rank = path.Meters > 0 ? (double)path.Score / path.Meters + path.Meters / 600.0 : 0;
            if (rank >= bestRank) continue;
            best = MakePlan(candidate.Id, path);
            bestRank = rank;
        }
        return best is not null ? (200, best) : (capacityLimited ? 429 : 503, null);

        (RoutePath? Path, bool Limited) Route(string destination)
        {
            var (route, limited) = planner.PlanWithCamera(new(start, destination, frame?.Counts, forecasts, blocked));
            return (route?.Quiet, limited);
        }
        TrailPlan MakePlan(string destination, RoutePath path) =>
            new(start, destination, path.Nodes, "dotnet", frame?.CapturedAtMs, limits);
    }
}

