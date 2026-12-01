using System.IdentityModel.Tokens.Jwt;
using System.Net;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Oversight.Blogs.Api.Contracts;
using Oversight.Blogs.Api.Data;
using Oversight.Blogs.Api.Services;

namespace Oversight.Blogs.Api.Controllers;

/// <summary>[ApiController] turns on automatic validation (400 in the shared envelope) for every controller below.</summary>
[ApiController]
public abstract class ApiController : ControllerBase
{
    protected IActionResult Ok(object? data, string? message = null) => base.Ok(ApiResponse.Ok(data, message));

    protected IActionResult Fail(HttpStatusCode code, string message) =>
        StatusCode((int)code, ApiResponse.Fail(code, message));

    protected int CurrentUserId => int.Parse(User.FindFirst(JwtRegisteredClaimNames.Sub)?.Value ?? "0");
}

/* ======================================================= public: posts */

/// <summary>Published posts. Used by the website build (GitHub Actions) — visitors never call this.</summary>
[Route("api/posts")]
public class PostsController : ApiController
{
    private readonly BlogsDbContext _db;
    public PostsController(BlogsDbContext db) => _db = db;

    [HttpGet]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        var posts = await _db.Posts.AsNoTracking()
            .Where(p => !p.IsDraft)
            .OrderByDescending(p => p.PublishedAt)
            .ToListAsync(ct);
        return Ok(posts.Select(PostDto.From));
    }

    [HttpGet("{slug}")]
    public async Task<IActionResult> Get(string slug, CancellationToken ct)
    {
        var post = await _db.Posts.AsNoTracking().FirstOrDefaultAsync(p => p.Slug == slug && !p.IsDraft, ct);
        return post is null ? Fail(HttpStatusCode.NotFound, "المقال غير موجود") : Ok(PostDto.From(post));
    }
}

/* ================================================================ auth */

[Route("api/auth")]
public class AuthController : ApiController
{
    private readonly BlogsDbContext _db;
    private readonly TokenService _tokens;
    private readonly LoginThrottle _throttle;
    private readonly IPasswordHasher<AdminUser> _hasher;

    public AuthController(BlogsDbContext db, TokenService tokens, LoginThrottle throttle, IPasswordHasher<AdminUser> hasher)
    {
        _db = db;
        _tokens = tokens;
        _throttle = throttle;
        _hasher = hasher;
    }

    private string ClientIp => HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";

    private static readonly AdminUser DummyUser = new();
    private static string? _dummyHash;

    private PasswordVerificationResult VerifyAgainstDummy(string password)
    {
        _dummyHash ??= _hasher.HashPassword(DummyUser, Guid.NewGuid().ToString());
        return _hasher.VerifyHashedPassword(DummyUser, _dummyHash, password);
    }

    [HttpPost("login")]
    public async Task<IActionResult> Login([FromBody] LoginInput input, CancellationToken ct)
    {
        if (_throttle.IsLocked(ClientIp, input.Email))
            return Fail(HttpStatusCode.TooManyRequests, "محاولات كثيرة خاطئة. حاول مرة أخرى بعد 15 دقيقة.");

        var email = input.Email.Trim().ToLowerInvariant();
        var user = await _db.AdminUsers.FirstOrDefaultAsync(u => u.Email == email, ct);

        // Verify against a throwaway hash when the email is unknown, so "no such
        // account" takes as long as "wrong password" and response time does not
        // reveal which emails have accounts.
        var result = user is null
            ? VerifyAgainstDummy(input.Password)
            : _hasher.VerifyHashedPassword(user, user.PasswordHash, input.Password);
        if (user is null) result = PasswordVerificationResult.Failed;

        if (user is null || result == PasswordVerificationResult.Failed)
        {
            _throttle.Fail(ClientIp, input.Email);
            return Fail(HttpStatusCode.Unauthorized, "البريد الإلكتروني أو كلمة المرور غير صحيحة");
        }

        _throttle.Reset(ClientIp, input.Email);
        if (result == PasswordVerificationResult.SuccessRehashNeeded)
            user.PasswordHash = _hasher.HashPassword(user, input.Password);
        user.LastLoginAt = DateTime.UtcNow;
        await _db.SaveChangesAsync(ct);

        var (token, expires) = _tokens.Create(user);
        return Ok(new LoginResult(token, expires, new UserDto(user.Id, user.Email, user.Name)));
    }

    [Authorize, HttpGet("me")]
    public async Task<IActionResult> Me(CancellationToken ct)
    {
        var user = await _db.AdminUsers.AsNoTracking().FirstOrDefaultAsync(u => u.Id == CurrentUserId, ct);
        return user is null ? Fail(HttpStatusCode.Unauthorized, "انتهت الجلسة") : Ok(new UserDto(user.Id, user.Email, user.Name));
    }

    [Authorize, HttpPost("change-password")]
    public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordInput input, CancellationToken ct)
    {
        var user = await _db.AdminUsers.FirstOrDefaultAsync(u => u.Id == CurrentUserId, ct);
        if (user is null) return Fail(HttpStatusCode.Unauthorized, "انتهت الجلسة");
        if (_hasher.VerifyHashedPassword(user, user.PasswordHash, input.CurrentPassword) == PasswordVerificationResult.Failed)
            return Fail(HttpStatusCode.BadRequest, "كلمة المرور الحالية غير صحيحة");

        user.PasswordHash = _hasher.HashPassword(user, input.NewPassword);
        await _db.SaveChangesAsync(ct);
        return Ok(null, "تم تغيير كلمة المرور");
    }
}

/* ======================================================= admin: posts */

[Authorize, Route("api/admin/posts")]
public class AdminPostsController : ApiController
{
    private readonly BlogsDbContext _db;
    private readonly SiteRebuildService _rebuild;

    public AdminPostsController(BlogsDbContext db, SiteRebuildService rebuild)
    {
        _db = db;
        _rebuild = rebuild;
    }

    [HttpGet]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        var posts = await _db.Posts.AsNoTracking().OrderByDescending(p => p.PublishedAt).ToListAsync(ct);
        return Ok(posts.Select(PostSummaryDto.From));
    }

    [HttpGet("{id:int}")]
    public async Task<IActionResult> Get(int id, CancellationToken ct)
    {
        var post = await _db.Posts.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id, ct);
        return post is null ? Fail(HttpStatusCode.NotFound, "المقال غير موجود") : Ok(PostDto.From(post));
    }

    [HttpPost]
    public async Task<IActionResult> Create([FromBody] PostInput input, CancellationToken ct)
    {
        if (await _db.Posts.AnyAsync(p => p.Slug == input.Slug.Trim(), ct))
            return SlugTaken();

        var post = new Post { CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
        input.ApplyTo(post);
        _db.Posts.Add(post);
        if (!await TrySaveAsync(ct)) return SlugTaken();

        var rebuild = post.IsDraft ? "not-needed" : await _rebuild.RequestAsync($"created {post.Slug}", CancellationToken.None);
        return Ok(new SaveResult(PostDto.From(post), rebuild), "تم حفظ المقال");
    }

    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(int id, [FromBody] PostInput input, CancellationToken ct)
    {
        var post = await _db.Posts.FirstOrDefaultAsync(p => p.Id == id, ct);
        if (post is null) return Fail(HttpStatusCode.NotFound, "المقال غير موجود");
        if (await _db.Posts.AnyAsync(p => p.Id != id && p.Slug == input.Slug.Trim(), ct))
            return SlugTaken();

        var wasLive = !post.IsDraft;
        input.ApplyTo(post);
        post.UpdatedAt = DateTime.UtcNow;
        if (!await TrySaveAsync(ct)) return SlugTaken();

        // A draft that stays a draft changes nothing on the public site.
        var rebuild = wasLive || !post.IsDraft ? await _rebuild.RequestAsync($"updated {post.Slug}", CancellationToken.None) : "not-needed";
        return Ok(new SaveResult(PostDto.From(post), rebuild), "تم حفظ المقال");
    }

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
    {
        var post = await _db.Posts.FirstOrDefaultAsync(p => p.Id == id, ct);
        if (post is null) return Fail(HttpStatusCode.NotFound, "المقال غير موجود");

        var wasLive = !post.IsDraft;
        _db.Posts.Remove(post);
        await _db.SaveChangesAsync(ct);

        var rebuild = wasLive ? await _rebuild.RequestAsync($"deleted {post.Slug}", CancellationToken.None) : "not-needed";
        return Ok(new SaveResult(new { id }, rebuild), "تم حذف المقال");
    }

    private IActionResult SlugTaken() => Fail(HttpStatusCode.Conflict, "يوجد مقال آخر بنفس الرابط");

    /// <summary>
    /// Saves, turning a unique-index violation on Slug into "false". The AnyAsync
    /// check above gives a friendly message in the normal case; the database index
    /// is what actually guarantees uniqueness when two saves race.
    /// </summary>
    private async Task<bool> TrySaveAsync(CancellationToken ct)
    {
        try
        {
            await _db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException ex) when (ex.InnerException is Microsoft.Data.SqlClient.SqlException { Number: 2601 or 2627 })
        {
            return false;
        }
    }

    /// <summary>Rebuild the website on demand (for example after a failed automatic rebuild).</summary>
    [HttpPost("rebuild")]
    public async Task<IActionResult> Rebuild(CancellationToken ct) =>
        Ok(new { siteRebuild = await _rebuild.RequestAsync("manual", ct) });
}

/* ===================================================== admin: uploads */

[Authorize, Route("api/admin/uploads")]
public class UploadsController : ApiController
{
    private readonly ImageStorage _storage;
    public UploadsController(ImageStorage storage) => _storage = storage;

    [HttpPost, RequestSizeLimit(20 * 1024 * 1024)]
    public async Task<IActionResult> Upload(IFormFile? file, CancellationToken ct)
    {
        if (file is null) return Fail(HttpStatusCode.BadRequest, "اختر صورة لرفعها");
        var (url, error) = await _storage.SaveAsync(file, Request, ct);
        return error is not null ? Fail(HttpStatusCode.BadRequest, error) : Ok(new { url });
    }
}

/* ==================================================== admin: settings */

[Authorize, Route("api/admin/settings")]
public class SettingsController : ApiController
{
    private readonly BlogsDbContext _db;
    public SettingsController(BlogsDbContext db) => _db = db;

    [HttpGet]
    public async Task<IActionResult> Get(CancellationToken ct) => Ok(SettingsDto.From(await LoadAsync(ct)));

    [HttpPut]
    public async Task<IActionResult> Save([FromBody] SettingsDto input, CancellationToken ct)
    {
        var rows = await _db.Settings.Where(s => SettingKeys.All.Contains(s.Key)).ToListAsync(ct);
        foreach (var (key, raw) in input.ToValues())
        {
            var value = string.IsNullOrWhiteSpace(raw) ? null : raw.Trim();
            var row = rows.FirstOrDefault(r => r.Key == key);
            if (row is null) _db.Settings.Add(new Setting { Key = key, Value = value });
            else row.Value = value;
        }
        await _db.SaveChangesAsync(ct);
        return Ok(SettingsDto.From(await LoadAsync(ct)), "تم حفظ الإعدادات");
    }

    private async Task<Dictionary<string, string?>> LoadAsync(CancellationToken ct) =>
        await _db.Settings.AsNoTracking()
            .Where(s => SettingKeys.All.Contains(s.Key))
            .ToDictionaryAsync(s => s.Key, s => s.Value, ct);
}
