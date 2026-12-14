namespace Wayfinder.Models;

internal sealed record TrailNode(string Id, string Kind, double X, double Y);
internal sealed record TrailGraph(TrailNode[] Nodes, int LayoutVersion = 2);
internal sealed record TrailContext(string[]? Visited, Dictionary<string, int>? Assigned, Dictionary<string, int>? Destinations);
internal sealed record TrailPoint(string Start, string To);
internal sealed record TrailPlan(string Start, string To, string[] Path, string Backend, long? CameraAt, Dictionary<string, int> Limits);
internal sealed record TrailResult(int Status, string Json);
internal sealed record CameraSnapshot(long CapturedAtMs, Dictionary<string, int> Counts, string Source);

