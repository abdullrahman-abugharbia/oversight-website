using System.IdentityModel.Tokens.Jwt;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;
using Oversight.Blogs.Api.Data;

namespace Oversight.Blogs.Api.Services;

/* ================================================================ options */

public class JwtOptions
{
    public string Issuer { get; set; } = "OversightBlogs";
    public string Audience { get; set; } = "OversightBlogsDashboard";
    public string SecurityKey { get; set; } = "";
    public int ExpiryHours { get; set; } = 12;
}

public class UploadOptions
{
    /// <summary>Folder outside the app folder, so files survive redeploys.</summary>
    public string Path { get; set; } = "uploads";
    /// <summary>Public base address of this API, used to build absolute image URLs.</summary>
    public string PublicBaseUrl { get; set; } = "";
    public int MaxMegabytes { get; set; } = 5;
}

public class GitHubOptions
{
    /// <summary>owner/name of the website repository.</summary>
    public string Repo { get; set; } = "";
    /// <summary>Fine-grained token with Contents: read and write on that repository only.</summary>
    public string Token { get; set; } = "";
    public string EventType { get; set; } = "blog-updated";
}

/* ================================================================== tokens */

public class TokenService
{
    /// <summary>Claim that ties a token to the password it was issued under.</summary>
    public const string StampClaim = "stamp";

    private readonly JwtOptions _opt;
    public TokenService(IOptions<JwtOptions> opt) => _opt = opt.Value;

    /// <summary>
    /// Short fingerprint of the stored password hash. Changing the password (or
    /// deleting the account) changes or removes it, which invalidates every token
    /// issued before — no extra column or token table needed.
    /// </summary>
    public static string Stamp(string passwordHash) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(passwordHash)))[..16];

    public (string token, DateTime expires) Create(AdminUser user)
    {
        var expires = DateTime.UtcNow.AddHours(_opt.ExpiryHours);
        var claims = new[]
        {
            new Claim(JwtRegisteredClaimNames.Sub, user.Id.ToString()),
            new Claim(JwtRegisteredClaimNames.Email, user.Email),
            new Claim(JwtRegisteredClaimNames.Name, user.Name),
            new Claim(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString("N")),
            new Claim(StampClaim, Stamp(user.PasswordHash)),
        };
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_opt.SecurityKey));
        var jwt = new JwtSecurityToken(_opt.Issuer, _opt.Audience, claims, DateTime.UtcNow, expires,
            new SigningCredentials(key, SecurityAlgorithms.HmacSha256));
        return (new JwtSecurityTokenHandler().WriteToken(jwt), expires);
    }
}

/* ========================================================== login throttle */

/// <summary>
/// Slows down password guessing. Two limits, both for 15 minutes:
///   - 5 failures for one email from one address (guessing one account), and
///   - 20 failures from one address across all emails (trying many accounts).
/// Both are keyed by address, so a stranger cannot lock the owner out from
/// elsewhere. In memory, which is enough for one IIS instance.
/// </summary>
public class LoginThrottle
{
    private const int MaxPerAccount = 5;
    private const int MaxPerAddress = 20;
    private static readonly TimeSpan Window = TimeSpan.FromMinutes(15);
    private readonly IMemoryCache _cache;
    public LoginThrottle(IMemoryCache cache) => _cache = cache;

    private static string AccountKey(string ip, string email) => $"login:{ip}:{email.Trim().ToLowerInvariant()}";
    private static string AddressKey(string ip) => $"login:{ip}";

    private int Count(string key) => _cache.TryGetValue(key, out int n) ? n : 0;

    public bool IsLocked(string ip, string email) =>
        Count(AccountKey(ip, email)) >= MaxPerAccount || Count(AddressKey(ip)) >= MaxPerAddress;

    public void Fail(string ip, string email)
    {
        foreach (var key in new[] { AccountKey(ip, email), AddressKey(ip) })
            _cache.Set(key, Count(key) + 1, Window);
    }

    /// <summary>A correct password clears that account's counter, not the address-wide one.</summary>
    public void Reset(string ip, string email) => _cache.Remove(AccountKey(ip, email));
}

/* ============================================================ site rebuild */

/// <summary>
/// The public blog pages are pre-built by GitHub Actions. After a post changes,
/// ask GitHub to rebuild the site (a repository_dispatch event); the build pulls
/// the published posts from this API.
/// </summary>
public class SiteRebuildService
{
    private readonly HttpClient _http;
    private readonly GitHubOptions _opt;
    private readonly ILogger<SiteRebuildService> _log;

    public SiteRebuildService(HttpClient http, IOptions<GitHubOptions> opt, ILogger<SiteRebuildService> log)
    {
        _http = http;
        _opt = opt.Value;
        _log = log;
    }

    /// <returns>"queued", "not-configured" or "failed".</returns>
    public async Task<string> RequestAsync(string reason, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(_opt.Repo) || string.IsNullOrWhiteSpace(_opt.Token))
            return "not-configured";

        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, $"https://api.github.com/repos/{_opt.Repo}/dispatches");
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _opt.Token);
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));
            req.Headers.UserAgent.Add(new ProductInfoHeaderValue("oversight-blogs-api", "1.0"));
            req.Headers.Add("X-GitHub-Api-Version", "2022-11-28");
            req.Content = new StringContent(
                JsonSerializer.Serialize(new { event_type = _opt.EventType, client_payload = new { reason } }),
                Encoding.UTF8, "application/json");

            using var res = await _http.SendAsync(req, ct);
            if (res.IsSuccessStatusCode) return "queued";

            _log.LogWarning("GitHub rebuild request failed: {Status} {Body}", (int)res.StatusCode, await res.Content.ReadAsStringAsync(ct));
            return "failed";
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "GitHub rebuild request failed");
            return "failed";
        }
    }
}

/* ================================================================= images */

public class ImageStorage
{
    private static readonly Dictionary<string, (string ext, byte[][] magic)> Allowed = new()
    {
        ["image/jpeg"] = (".jpg", new[] { new byte[] { 0xFF, 0xD8, 0xFF } }),
        ["image/png"] = (".png", new[] { new byte[] { 0x89, 0x50, 0x4E, 0x47 } }),
        ["image/webp"] = (".webp", new[] { new byte[] { 0x52, 0x49, 0x46, 0x46 } }),
        ["image/gif"] = (".gif", new[] { new byte[] { 0x47, 0x49, 0x46, 0x38 } }),
    };

    private readonly UploadOptions _opt;
    private readonly string _root;

    public ImageStorage(IOptions<UploadOptions> opt, IWebHostEnvironment env)
    {
        _opt = opt.Value;
        _root = System.IO.Path.IsPathRooted(_opt.Path) ? _opt.Path : System.IO.Path.Combine(env.ContentRootPath, _opt.Path);
        Directory.CreateDirectory(_root);
    }

    public string RootPath => _root;
    public long MaxBytes => _opt.MaxMegabytes * 1024L * 1024L;

    /// <returns>The public URL, or an Arabic error message.</returns>
    public async Task<(string? url, string? error)> SaveAsync(IFormFile file, HttpRequest request, CancellationToken ct)
    {
        if (file.Length == 0) return (null, "الملف فارغ");
        if (file.Length > MaxBytes) return (null, $"حجم الصورة أكبر من {_opt.MaxMegabytes} ميجابايت");
        if (!Allowed.TryGetValue(file.ContentType.ToLowerInvariant(), out var kind))
            return (null, "الصيغ المسموحة: JPG و PNG و WebP و GIF");

        // Check the file really is that type, not just named like it.
        var head = new byte[12];
        await using (var s = file.OpenReadStream())
            _ = await s.ReadAsync(head.AsMemory(0, head.Length), ct);
        var looksRight = kind.magic.Any(m => head.Take(m.Length).SequenceEqual(m));
        if (kind.ext == ".webp") looksRight &= Encoding.ASCII.GetString(head, 8, 4) == "WEBP";
        if (!looksRight) return (null, "الملف ليس صورة صالحة");

        var now = DateTime.UtcNow;
        var rel = $"blog/{now:yyyy}/{now:MM}/{Guid.NewGuid():N}{kind.ext}";
        var full = System.IO.Path.Combine(_root, rel.Replace('/', System.IO.Path.DirectorySeparatorChar));
        Directory.CreateDirectory(System.IO.Path.GetDirectoryName(full)!);
        await using (var outStream = File.Create(full))
            await file.CopyToAsync(outStream, ct);

        var baseUrl = string.IsNullOrWhiteSpace(_opt.PublicBaseUrl)
            ? $"{request.Scheme}://{request.Host}"
            : _opt.PublicBaseUrl.TrimEnd('/');
        return ($"{baseUrl}/uploads/{rel}", null);
    }
}
