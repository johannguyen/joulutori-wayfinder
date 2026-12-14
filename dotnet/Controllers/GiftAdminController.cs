using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using Wayfinder.Services;

namespace Wayfinder.Controllers;

[ApiController]
[Route("/api/trail/gift-admin")]
[RequestSizeLimit(1024)]
public sealed class GiftAdminController(TrailDatabase database, IConfiguration config) : ControllerBase
{
    [HttpPost]
    public async Task<IActionResult> Execute([FromBody] JsonElement body, CancellationToken cancellation)
    {
        var staff = config["GIFT_STAFF_TOKEN"];
        if (staff is null || staff.Length is < 32 or > 128 || staff.Any(c => !IsHex(c)))
            return StatusCode(503, new { error = "Staff redemption is not configured." });
        var provided = Request.Headers.Authorization.ToString();
        if (!CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes("Bearer " + staff),
                Encoding.UTF8.GetBytes(provided)))
            return Unauthorized(new { error = "Staff key required." });
        if (body.ValueKind != JsonValueKind.Object
            || !body.TryGetProperty("receipt", out var receipt) || receipt.ValueKind != JsonValueKind.String
            || receipt.GetString() is not { Length: 36 } value || !Guid.TryParseExact(value, "D", out var ticket)
            || !body.TryGetProperty("redeem", out var redeem) || redeem.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
            return BadRequest(new { error = "Invalid gift QR." });
        if (database.Source is null)
            return StatusCode(503, new { error = "Gift service is unavailable." });
        try
        {
            await using var command = database.Source.CreateCommand("SELECT trail_gift_receipt($1::text,$2::boolean)::text");
            command.Parameters.Add(new NpgsqlParameter { Value = ticket.ToString("D") });
            command.Parameters.Add(new NpgsqlParameter { Value = redeem.GetBoolean() });
            var json = (string)(await command.ExecuteScalarAsync(cancellation))!;
            return Content(json, "application/json");
        }
        catch (NpgsqlException) { return StatusCode(503, new { error = "Gift service is unavailable." }); }
    }

    private static bool IsHex(char c) => c is >= '0' and <= '9' or >= 'a' and <= 'f';
}
