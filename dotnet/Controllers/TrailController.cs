using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Wayfinder.Services;

namespace Wayfinder.Controllers;

[ApiController]
[Route("/api/trail")]
[Consumes("application/json")]
[RequestSizeLimit(16000)]
public sealed class TrailController(TrailService service) : ControllerBase
{
    [HttpPost("start")]
    public Task<IActionResult> Start([FromBody] JsonElement body) => Execute("start", body);

    [HttpPost("resume")]
    public Task<IActionResult> Resume([FromBody] JsonElement body) => Execute("resume", body);

    [HttpPost("scan")]
    public Task<IActionResult> Scan([FromBody] JsonElement body) => Execute("scan", body);

    [HttpPost("leave")]
    public Task<IActionResult> Leave([FromBody] JsonElement body) => Execute("leave", body);

    private async Task<IActionResult> Execute(string action, JsonElement body)
    {
        if (body.ValueKind != JsonValueKind.Object) return BadRequest(new { error = "Invalid trail request" });
        var player = Request.Cookies.TryGetValue("trail_browser", out var cookie)
            && cookie is { Length: 32 } && cookie.All(c => c is >= 'a' and <= 'f' or >= '0' and <= '9')
            ? cookie : null;
        if (player is null)
        {
            player = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
            Response.Cookies.Append("trail_browser", player, new CookieOptions
            {
                Path = "/api/trail",
                HttpOnly = true,
                SameSite = SameSiteMode.Lax,
                Secure = Request.IsHttps || Request.Headers["X-Forwarded-Proto"] == "https",
                MaxAge = TimeSpan.FromDays(1),
            });
        }
        var result = await service.Execute(action, player, body, HttpContext.RequestAborted);
        return new ContentResult { StatusCode = result.Status, ContentType = "application/json", Content = result.Json };
    }
}

