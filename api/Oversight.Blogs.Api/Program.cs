using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.FileProviders;
using Microsoft.IdentityModel.Tokens;
using Oversight.Blogs.Api.Contracts;
using Oversight.Blogs.Api.Data;
using Oversight.Blogs.Api.Services;

var builder = WebApplication.CreateBuilder(args);
var config = builder.Configuration;

/* ------------------------------------------------------------ services */

builder.Services.AddDbContext<BlogsDbContext>(o => o.UseSqlServer(config.GetConnectionString("BlogsConnection")));

builder.Services.Configure<JwtOptions>(config.GetSection("Jwt"));
builder.Services.Configure<UploadOptions>(config.GetSection("Uploads"));
builder.Services.Configure<GitHubOptions>(config.GetSection("GitHub"));

builder.Services.AddMemoryCache();
builder.Services.AddSingleton<LoginThrottle>();
builder.Services.AddSingleton<TokenService>();
builder.Services.AddSingleton<ImageStorage>();
builder.Services.AddScoped<IPasswordHasher<AdminUser>, PasswordHasher<AdminUser>>();
builder.Services.AddHttpClient<SiteRebuildService>(c => c.Timeout = TimeSpan.FromSeconds(10));

builder.Services
    .AddControllers()
    .AddJsonOptions(o => o.JsonSerializerOptions.Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping);

// Validation errors use the same { status, data, messages, code } envelope as everything else.
builder.Services.Configure<ApiBehaviorOptions>(o => o.InvalidModelStateResponseFactory = ctx =>
{
    var errors = ctx.ModelState.Where(e => e.Value?.Errors.Count > 0)
        .ToDictionary(e => e.Key, e => e.Value!.Errors.Select(x => x.ErrorMessage).ToArray());
    var first = errors.Values.SelectMany(v => v).FirstOrDefault() ?? "البيانات غير صالحة";
    return new BadRequestObjectResult(ApiResponse.Fail(HttpStatusCode.BadRequest, first, errors));
});

var jwt = config.GetSection("Jwt").Get<JwtOptions>() ?? new JwtOptions();
var isCommand = args.Length > 0 && !args[0].StartsWith('-');
if (!isCommand && Encoding.UTF8.GetByteCount(jwt.SecurityKey) < 32)
    throw new InvalidOperationException("Jwt:SecurityKey must be at least 32 bytes. Set it in appsettings.Production.json.");

builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        o.MapInboundClaims = false;
        o.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = jwt.Issuer,
            ValidAudience = jwt.Audience,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwt.SecurityKey.PadRight(32))),
            ClockSkew = TimeSpan.FromMinutes(1),
        };
        o.Events = new JwtBearerEvents
        {
            // A valid signature is not enough: the account must still exist and the
            // password must not have changed since the token was issued.
            OnTokenValidated = async ctx =>
            {
                var sub = ctx.Principal?.FindFirst(JwtRegisteredClaimNames.Sub)?.Value;
                var stamp = ctx.Principal?.FindFirst(TokenService.StampClaim)?.Value;
                var db = ctx.HttpContext.RequestServices.GetRequiredService<BlogsDbContext>();
                var hash = int.TryParse(sub, out var id)
                    ? await db.AdminUsers.AsNoTracking().Where(u => u.Id == id).Select(u => u.PasswordHash).FirstOrDefaultAsync(ctx.HttpContext.RequestAborted)
                    : null;
                if (hash is null || stamp != TokenService.Stamp(hash)) ctx.Fail("Session is no longer valid.");
            },
            OnChallenge = async ctx =>
            {
                ctx.HandleResponse();
                ctx.Response.StatusCode = 401;
                await ctx.Response.WriteAsJsonAsync(ApiResponse.Fail(HttpStatusCode.Unauthorized, "يجب تسجيل الدخول"));
            },
        };
    });
builder.Services.AddAuthorization();

var origins = config.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? Array.Empty<string>();
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .WithOrigins(origins)
    .AllowAnyHeader()
    .WithMethods("GET", "POST", "PUT", "DELETE")));

var app = builder.Build();

/* ------------------------------------------------- deploy-time commands */

// dotnet Oversight.Blogs.Api.dll migrate
// dotnet Oversight.Blogs.Api.dll create-admin <email> "<name>"   (password from OVERSIGHT_ADMIN_PASSWORD)
//
// The deploy script runs these as the Windows administrator, so the IIS app pool
// itself only needs to read and write rows — never to change the schema.
if (isCommand)
{
    Environment.ExitCode = await Commands.RunAsync(app.Services, args);
    return;
}

/* ------------------------------------------------------------- pipeline */

app.UseForwardedHeaders(new ForwardedHeadersOptions
{
    ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
});

app.UseExceptionHandler(e => e.Run(async ctx =>
{
    var ex = ctx.Features.Get<IExceptionHandlerFeature>()?.Error;
    app.Logger.LogError(ex, "Unhandled error on {Path}", ctx.Request.Path);
    ctx.Response.StatusCode = 500;
    await ctx.Response.WriteAsJsonAsync(ApiResponse.Fail(HttpStatusCode.InternalServerError, "حدث خطأ غير متوقع"));
}));

var storage = app.Services.GetRequiredService<ImageStorage>();
app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = new PhysicalFileProvider(storage.RootPath),
    RequestPath = "/uploads",
    OnPrepareResponse = ctx =>
    {
        ctx.Context.Response.Headers["Cache-Control"] = "public, max-age=31536000, immutable";
        ctx.Context.Response.Headers["Access-Control-Allow-Origin"] = "*";
        ctx.Context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    },
});

// Passwords and sign-in tokens must never travel unencrypted. The server also
// listens on plain HTTP (port 80 for the certificate check, 8090 for testing by
// IP), so sign-in and admin calls are refused there unless they come from the
// server itself. Public reads (/api/posts, /health) stay available over HTTP.
app.Use(async (ctx, next) =>
{
    var path = ctx.Request.Path;
    var sensitive = path.StartsWithSegments("/api/auth") || path.StartsWithSegments("/api/admin");
    var local = ctx.Connection.RemoteIpAddress is { } ip && IPAddress.IsLoopback(ip);
    if (sensitive && !ctx.Request.IsHttps && !local && !app.Environment.IsDevelopment())
    {
        ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
        await ctx.Response.WriteAsJsonAsync(ApiResponse.Fail(HttpStatusCode.Forbidden, "يجب استخدام اتصال آمن (HTTPS)"));
        return;
    }
    await next();
});

if (!app.Environment.IsDevelopment()) app.UseHsts();

app.UseCors();
app.UseAuthentication();
app.UseAuthorization();

app.Use(async (ctx, next) =>
{
    ctx.Response.Headers["X-Content-Type-Options"] = "nosniff";
    ctx.Response.Headers["Cache-Control"] = "no-store";
    await next();
});

app.MapControllers();
app.MapGet("/health", async (BlogsDbContext db) =>
    await db.Database.CanConnectAsync()
        ? Results.Ok(ApiResponse.Ok(new { database = "ok" }))
        : Results.Json(ApiResponse.Fail(HttpStatusCode.ServiceUnavailable, "database unreachable"), statusCode: 503));
app.MapGet("/", () => Results.Ok(ApiResponse.Ok(new { service = "oversight-blogs-api" })));

app.Run();

/* ====================================================================== */

static class Commands
{
    public static async Task<int> RunAsync(IServiceProvider services, string[] args)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<BlogsDbContext>();

        switch (args[0])
        {
            case "migrate":
                await db.Database.MigrateAsync();
                Console.WriteLine("[OK] Database is up to date.");
                return 0;

            case "create-admin":
            {
                if (args.Length < 2) { Console.Error.WriteLine("Usage: create-admin <email> [name]"); return 2; }
                var password = Environment.GetEnvironmentVariable("OVERSIGHT_ADMIN_PASSWORD");
                if (string.IsNullOrWhiteSpace(password) || password.Length < 10)
                {
                    Console.Error.WriteLine("Set OVERSIGHT_ADMIN_PASSWORD (at least 10 characters).");
                    return 2;
                }

                var email = args[1].Trim().ToLowerInvariant();
                var name = args.Length > 2 ? args[2] : email;
                var hasher = scope.ServiceProvider.GetRequiredService<IPasswordHasher<AdminUser>>();
                var user = await db.AdminUsers.FirstOrDefaultAsync(u => u.Email == email);
                if (user is null)
                {
                    user = new AdminUser { Email = email, Name = name, CreatedAt = DateTime.UtcNow };
                    db.AdminUsers.Add(user);
                }
                user.PasswordHash = hasher.HashPassword(user, password);
                await db.SaveChangesAsync();
                Console.WriteLine($"[OK] Admin account ready: {email}");
                return 0;
            }

            case "has-admin":
                return await db.AdminUsers.AnyAsync() ? 0 : 1;

            default:
                Console.Error.WriteLine($"Unknown command '{args[0]}'. Commands: migrate, create-admin, has-admin.");
                return 2;
        }
    }
}
