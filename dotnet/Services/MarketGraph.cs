using System.Text.Json;
using Wayfinder.Models;

namespace Wayfinder.Services;

public sealed class MarketGraph
{
    private readonly Dictionary<string, MarketEdge[]> adjacency;

    private MarketGraph(byte[] json, MarketEdge[] edges, Dictionary<string, MarketEdge[]> adjacency)
    {
        Json = json;
        Edges = Array.AsReadOnly(edges);
        this.adjacency = adjacency;
    }

    public byte[] Json { get; }
    public IReadOnlyList<MarketEdge> Edges { get; }
    public bool Contains(string node) => adjacency.ContainsKey(node);
    public IReadOnlyList<MarketEdge> Adjacent(string node) => adjacency[node];

    public static MarketGraph Load(string path)
    {
        var json = File.ReadAllBytes(path);
        var data = JsonSerializer.Deserialize<MarketDefinition>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web))
            ?? throw new InvalidDataException("Market definition must be a JSON object.");
        var map = new Dictionary<string, List<MarketEdge>>(StringComparer.Ordinal);
        if (data.Nodes is not { Length: > 0 } || data.Edges is null)
            throw new InvalidDataException("Market definition requires nodes and edges.");
        foreach (var node in data.Nodes)
            if (node is null || string.IsNullOrWhiteSpace(node.Id) || !map.TryAdd(node.Id, []))
                throw new InvalidDataException("Market node IDs must be nonempty and unique.");
        var usedEdges = new HashSet<string>(StringComparer.Ordinal);
        foreach (var edge in data.Edges)
        {
            if (edge is null || string.IsNullOrWhiteSpace(edge.Id) || !usedEdges.Add(edge.Id)
                || edge.A is null || edge.B is null || edge.A == edge.B
                || !map.TryGetValue(edge.A, out var a) || !map.TryGetValue(edge.B, out var b)
                || edge.Meters is <= 0 or > 100_000 || edge.Capacity is <= 0 or > 1_000_000
                || string.IsNullOrWhiteSpace(edge.Lane) || !RoutePlanner.CameraAreas.Contains(edge.Area))
                throw new InvalidDataException("Market edges require valid endpoints, unique IDs, distances and capacities.");
            a.Add(edge);
            b.Add(edge);
        }
        return new MarketGraph(json, data.Edges, map.ToDictionary(
            pair => pair.Key,
            pair => pair.Value.OrderBy(e => e.Id, StringComparer.Ordinal).ToArray(),
            StringComparer.Ordinal));
    }
}
