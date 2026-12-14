using Microsoft.Extensions.FileProviders;
using Wayfinder.Services;

var builder = WebApplication.CreateBuilder(args);
var marketFile = builder.Configuration["MARKET_FILE"] ?? "/app/data/market.json";
var webRoot = Path.GetFullPath(builder.Configuration["WEB_ROOT"] ?? "/app/web");
var graph = MarketGraph.Load(marketFile);
builder.Services.AddSingleton(graph);
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<RoutePlanner>();
builder.Services.AddControllers();
builder.Services.AddHttpClient("trail-camera");
builder.Services.AddSingleton<TrailDatabase>();
builder.Services.AddSingleton<TrailPlanner>();
builder.Services.AddSingleton<TrailService>();
builder.Services.AddHostedService<TrailSweep>();

var app = builder.Build();
if (Directory.Exists(webRoot))
{
    var provider = new PhysicalFileProvider(webRoot);
    app.Lifetime.ApplicationStopped.Register(provider.Dispose);
    app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = provider });
    app.UseStaticFiles(new StaticFileOptions { FileProvider = provider });
}
app.Use(async (context, next) =>
{
    if (context.Request.Path.StartsWithSegments("/api/trail"))
    {
        context.Response.Headers.CacheControl = "no-store";
        context.Response.Headers.XContentTypeOptions = "nosniff";
        context.Response.OnStarting(() =>
        {
            if (context.Response.StatusCode is 429 or 503)
                context.Response.Headers.RetryAfter = context.Response.StatusCode == 429 ? "5" : "1";
            return Task.CompletedTask;
        });
    }
    await next();
});
app.MapControllers();
app.Run();

