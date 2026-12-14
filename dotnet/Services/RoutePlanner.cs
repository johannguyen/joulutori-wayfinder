using Wayfinder.Models;

namespace Wayfinder.Services;

public sealed class RoutePlanner(MarketGraph graph, TimeProvider time)
{
    internal static readonly string[] CameraAreas = ["northwest", "info", "north-market", "northeast", "fountain", "south-aisle", "market-ring", "stage"];
    private static readonly string[] Phases = ["west", "east", "calm"];

    private static readonly Comparer<(long Score, string Node)> Priority =
        Comparer<(long Score, string Node)>.Create((a, b) =>
        {
            var byScore = a.Score.CompareTo(b.Score);
            return byScore != 0 ? byScore : StringComparer.Ordinal.Compare(a.Node, b.Node);
        });

    public RouteResponse? Plan(string? from, string? to, string scenario)
    {
        if (from is null || to is null || !graph.Contains(from) || !graph.Contains(to)
            || scenario is not ("auto" or "west" or "east" or "calm")) return null;

        var phase = scenario == "auto" ? Phases[(int)((time.GetUtcNow().ToUnixTimeSeconds() / 18) % 3)] : scenario;
        // The feed is a scenario generator, not live venue telemetry. Both
        // policies receive the same counts, generated from source edge order.
        var counts = graph.Edges.Select((edge, index) => (edge.Id,
            phase != "calm" && edge.Lane == phase
                ? edge.Capacity + 4 + index * 3 % 7
                : 2 + index * 3 % 5)).ToDictionary(p => p.Id, p => p.Item2, StringComparer.Ordinal);
        return PlanWeighted(from, to, counts, "simulated", scenario, phase);
    }

    public RouteResponse? PlanWithCamera(CameraRouteRequest request)
    {
        if (request.From is null || request.To is null || !graph.Contains(request.From) || !graph.Contains(request.To))
            return null;
        var areas = request.Areas;
        if (areas is not null && (areas.Count != CameraAreas.Length
            || CameraAreas.Any(id => !areas.TryGetValue(id, out var count) || count is < 0 or > 10_000)))
            return null;
        var counts = graph.Edges.ToDictionary(edge => edge.Id,
            edge => edge.Area == "info" || areas is null ? 0 : areas[edge.Area], StringComparer.Ordinal);
        var source = areas is null ? "distance-only" : "flow-mqtt";
        return PlanWeighted(request.From, request.To, counts, source, "camera", source);
    }

    private RouteResponse? PlanWeighted(string from, string to, IReadOnlyDictionary<string, int> counts,
        string source, string scenario, string phase)
    {
        var shortest = Find(from, to, edge => edge.Meters);
        var quiet = Find(from, to, edge =>
        {
            var crowdPenalty = (3L * edge.Meters * counts[edge.Id] + edge.Capacity - 1) / edge.Capacity;
            return edge.Meters + crowdPenalty;
        });
        return shortest is null || quiet is null ? null : new RouteResponse("dotnet", source, scenario, phase, counts, shortest, quiet);
    }

    private RoutePath? Find(string from, string to, Func<MarketEdge, long> weight)
    {
        var queue = new PriorityQueue<string, (long, string)>(Priority);
        var cost = new Dictionary<string, long>(StringComparer.Ordinal) { [from] = 0 };
        var parents = new Dictionary<string, (string Node, MarketEdge Edge)>(StringComparer.Ordinal);
        queue.Enqueue(from, (0, from));
        while (queue.TryDequeue(out var here, out var priority))
        {
            if (cost[here] != priority.Item1) continue; // An improved path superseded this entry.
            if (here == to)
            {
                var nodes = new List<string> { to };
                var edges = new List<string>();
                long meters = 0;
                for (var node = to; parents.TryGetValue(node, out var parent); node = parent.Node)
                {
                    nodes.Add(parent.Node);
                    edges.Add(parent.Edge.Id);
                    meters += parent.Edge.Meters;
                }
                nodes.Reverse();
                edges.Reverse();
                return new RoutePath([.. nodes], [.. edges], meters, priority.Item1);
            }
            foreach (var edge in graph.Adjacent(here))
            {
                var next = edge.A == here ? edge.B : edge.A;
                var score = priority.Item1 + weight(edge);
                // Equal scores keep the first route visited in ordinal order.
                if (cost.TryGetValue(next, out var best) && score >= best) continue;
                cost[next] = score;
                parents[next] = (here, edge);
                queue.Enqueue(next, (score, next));
            }
        }
        return null;
    }
}
