using System.Text.Json.Serialization;

namespace Wayfinder.Models;

public sealed record MarketDefinition(MarketNode[] Nodes, MarketEdge[] Edges);
public sealed record MarketNode(string Id);
public sealed record MarketEdge(string Id, string A, string B, int Meters, string Lane, int Capacity, string Area);
public sealed record RoutePath(string[] Nodes, string[] Edges, long Meters, long Score);
public sealed record RouteResponse(string Backend, string Source, string Scenario, string Phase,
    IReadOnlyDictionary<string, int> Counts, RoutePath Shortest, RoutePath Quiet);

public sealed record CameraRouteRequest(string? From, string? To, Dictionary<string, int>? Areas,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] Dictionary<string, int>? Assigned = null,
    string?[]? Blocked = null);

