using Microsoft.AspNetCore.Mvc;
using Wayfinder.Services;

namespace Wayfinder.Controllers;

[ApiController]
public sealed class WayfinderController(MarketGraph graph, RoutePlanner planner) : ControllerBase
{
    [HttpGet("/health")]
    public IActionResult Health() => Ok(new { backend = "dotnet" });

    [HttpGet("/api/market")]
    public IActionResult Market() => File(graph.Json, "application/json");

    [HttpGet("/api/route")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    public IActionResult Route([FromQuery] string? from, [FromQuery] string? to, [FromQuery] string? scenario)
    {
        // MVC converts an explicit empty query value to null. The default
        // scenario applies only when the caller did not send the parameter.
        if (scenario is null && Request.Query.ContainsKey("scenario"))
            return BadRequest(new { error = "Expected scenario auto, west, east or calm." });
        var result = planner.Plan(from, to, scenario ?? "auto");
        return result is null
            ? BadRequest(new { error = "Expected valid from, to and scenario; a connected path is required." })
            : Ok(result);
    }
}
