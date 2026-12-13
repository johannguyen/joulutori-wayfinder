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

var app = builder.Build();
if (Directory.Exists(webRoot))
{
    var provider = new PhysicalFileProvider(webRoot);
    app.Lifetime.ApplicationStopped.Register(provider.Dispose);
    app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = provider });
    app.UseStaticFiles(new StaticFileOptions { FileProvider = provider });
}
app.MapControllers();
app.Run();
