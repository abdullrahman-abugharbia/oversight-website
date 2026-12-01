using System.ComponentModel.DataAnnotations;
using System.Net;
using Oversight.Blogs.Api.Data;

namespace Oversight.Blogs.Api.Contracts;

/// <summary>
/// Every response uses the same envelope as the Inspectex API (BI.API ResponseObject):
/// { status, data, messages, code }.
/// </summary>
public class ApiResponse
{
    public bool status { get; set; }
    public object? data { get; set; }
    public string? messages { get; set; }
    public HttpStatusCode code { get; set; } = HttpStatusCode.OK;

    public static ApiResponse Ok(object? data = null, string? message = null) =>
        new() { status = true, data = data, messages = message };

    public static ApiResponse Fail(HttpStatusCode code, string message, object? data = null) =>
        new() { status = false, code = code, messages = message, data = data };
}

/* ---------------------------------------------------------------- posts */

public record PostDto(
    int Id,
    string Slug,
    bool IsDraft,
    DateTime PublishedAt,
    string? CoverUrl,
    string? CoverAlt,
    string TitleAr,
    string? DescriptionAr,
    string BodyAr,
    string? TitleEn,
    string? DescriptionEn,
    string? BodyEn,
    DateTime CreatedAt,
    DateTime UpdatedAt)
{
    public static PostDto From(Post p) => new(
        p.Id, p.Slug, p.IsDraft, DateTime.SpecifyKind(p.PublishedAt, DateTimeKind.Utc), p.CoverUrl, p.CoverAlt,
        p.TitleAr, p.DescriptionAr, p.BodyAr, p.TitleEn, p.DescriptionEn, p.BodyEn,
        DateTime.SpecifyKind(p.CreatedAt, DateTimeKind.Utc), DateTime.SpecifyKind(p.UpdatedAt, DateTimeKind.Utc));
}

/// <summary>A row in the dashboard's post list — no bodies.</summary>
public record PostSummaryDto(int Id, string Slug, bool IsDraft, DateTime PublishedAt, string TitleAr, string? TitleEn, string? CoverUrl, DateTime UpdatedAt)
{
    public static PostSummaryDto From(Post p) => new(
        p.Id, p.Slug, p.IsDraft, DateTime.SpecifyKind(p.PublishedAt, DateTimeKind.Utc), p.TitleAr, p.TitleEn, p.CoverUrl,
        DateTime.SpecifyKind(p.UpdatedAt, DateTimeKind.Utc));
}

public class PostInput : IValidatableObject
{
    [Required(ErrorMessage = "رابط المقال مطلوب")]
    [StringLength(120)]
    [RegularExpression("^[a-z0-9]+(-[a-z0-9]+)*$", ErrorMessage = "رابط المقال: أحرف إنجليزية صغيرة وأرقام وشرطات فقط")]
    public string Slug { get; set; } = "";

    public bool IsDraft { get; set; }
    public DateTime? PublishedAt { get; set; }

    [StringLength(500)] public string? CoverUrl { get; set; }
    [StringLength(300)] public string? CoverAlt { get; set; }

    [Required(ErrorMessage = "العنوان العربي مطلوب")]
    [StringLength(200)]
    public string TitleAr { get; set; } = "";

    [StringLength(400)] public string? DescriptionAr { get; set; }

    [StringLength(200_000, ErrorMessage = "نص المقال طويل جداً")]
    public string? BodyAr { get; set; }

    [StringLength(200)] public string? TitleEn { get; set; }
    [StringLength(400)] public string? DescriptionEn { get; set; }

    [StringLength(200_000, ErrorMessage = "نص المقال طويل جداً")]
    public string? BodyEn { get; set; }

    public IEnumerable<ValidationResult> Validate(ValidationContext context)
    {
        if (!IsDraft && string.IsNullOrWhiteSpace(BodyAr))
            yield return new ValidationResult("نص المقال العربي مطلوب قبل النشر", new[] { nameof(BodyAr) });

        if (!string.IsNullOrWhiteSpace(CoverUrl) &&
            !(Uri.TryCreate(CoverUrl, UriKind.Absolute, out var u) && (u.Scheme == Uri.UriSchemeHttps || u.Scheme == Uri.UriSchemeHttp)) &&
            !CoverUrl.StartsWith('/'))
            yield return new ValidationResult("رابط صورة الغلاف غير صالح", new[] { nameof(CoverUrl) });
    }

    public void ApplyTo(Post p)
    {
        static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

        p.Slug = Slug.Trim();
        p.IsDraft = IsDraft;
        // An edit without a date keeps the post's current date; a new post defaults to now.
        p.PublishedAt = PublishedAt?.ToUniversalTime() ?? (p.PublishedAt == default ? DateTime.UtcNow : p.PublishedAt);
        p.CoverUrl = Clean(CoverUrl);
        p.CoverAlt = Clean(CoverAlt);
        p.TitleAr = TitleAr.Trim();
        p.DescriptionAr = Clean(DescriptionAr);
        p.BodyAr = BodyAr ?? "";
        p.TitleEn = Clean(TitleEn);
        p.DescriptionEn = Clean(DescriptionEn);
        p.BodyEn = Clean(BodyEn);
    }
}

/* ----------------------------------------------------------------- auth */

public class LoginInput
{
    [Required, EmailAddress, StringLength(256)] public string Email { get; set; } = "";
    [Required, StringLength(200)] public string Password { get; set; } = "";
}

public class ChangePasswordInput
{
    [Required] public string CurrentPassword { get; set; } = "";

    [Required, StringLength(200, MinimumLength = 10, ErrorMessage = "كلمة المرور الجديدة يجب أن تكون 10 أحرف على الأقل")]
    public string NewPassword { get; set; } = "";
}

public record UserDto(int Id, string Email, string Name);

public record LoginResult(string Token, DateTime ExpiresAt, UserDto User);

/* ------------------------------------------------------------- settings */

/// <summary>
/// Dashboard settings. The Google fields only build links: the dashboard opens
/// Google's own sign-in, and the owner signs in to Google there. No Google
/// password or token is ever stored here.
/// </summary>
public class SettingsDto : IValidatableObject
{
    [StringLength(1000)] public string? LookerStudioUrl { get; set; }

    [StringLength(256), EmailAddress(ErrorMessage = "بريد حساب جوجل غير صالح")]
    public string? GoogleAccountEmail { get; set; }

    [StringLength(20), RegularExpression(@"^\d+$", ErrorMessage = "رقم خاصية Google Analytics أرقام فقط")]
    public string? GaPropertyId { get; set; }

    [StringLength(20), RegularExpression(@"^\d+$", ErrorMessage = "رقم حساب Tag Manager أرقام فقط")]
    public string? GtmAccountId { get; set; }

    [StringLength(20), RegularExpression(@"^\d+$", ErrorMessage = "رقم حاوية Tag Manager أرقام فقط")]
    public string? GtmContainerId { get; set; }

    /// <summary>"sc-domain:oversight-sa.com" (Domain property) or "https://oversight-sa.com/" (URL prefix).</summary>
    [StringLength(300)]
    public string? SearchConsoleProperty { get; set; }

    public IEnumerable<ValidationResult> Validate(ValidationContext context)
    {
        var url = LookerStudioUrl?.Trim();
        if (!string.IsNullOrEmpty(url) &&
            !(Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttps &&
              (u.Host == "lookerstudio.google.com" || u.Host == "datastudio.google.com")))
            yield return new ValidationResult("الرابط يجب أن يكون تقريراً من lookerstudio.google.com", new[] { nameof(LookerStudioUrl) });

        var sc = SearchConsoleProperty?.Trim();
        if (!string.IsNullOrEmpty(sc) &&
            !System.Text.RegularExpressions.Regex.IsMatch(sc, @"^(sc-domain:[a-z0-9.-]+|https?://[a-z0-9.-]+/)$"))
            yield return new ValidationResult("خاصية Search Console غير صالحة", new[] { nameof(SearchConsoleProperty) });

        if (string.IsNullOrWhiteSpace(GtmAccountId) != string.IsNullOrWhiteSpace(GtmContainerId))
            yield return new ValidationResult("أدخل رقم حساب Tag Manager ورقم الحاوية معاً", new[] { nameof(GtmContainerId) });
    }

    public Dictionary<string, string?> ToValues() => new()
    {
        [SettingKeys.LookerStudioUrl] = LookerStudioUrl,
        [SettingKeys.GoogleAccountEmail] = GoogleAccountEmail,
        [SettingKeys.GaPropertyId] = GaPropertyId,
        [SettingKeys.GtmAccountId] = GtmAccountId,
        [SettingKeys.GtmContainerId] = GtmContainerId,
        [SettingKeys.SearchConsoleProperty] = SearchConsoleProperty,
    };

    public static SettingsDto From(IReadOnlyDictionary<string, string?> v) => new()
    {
        LookerStudioUrl = v.GetValueOrDefault(SettingKeys.LookerStudioUrl),
        GoogleAccountEmail = v.GetValueOrDefault(SettingKeys.GoogleAccountEmail),
        GaPropertyId = v.GetValueOrDefault(SettingKeys.GaPropertyId),
        GtmAccountId = v.GetValueOrDefault(SettingKeys.GtmAccountId),
        GtmContainerId = v.GetValueOrDefault(SettingKeys.GtmContainerId),
        SearchConsoleProperty = v.GetValueOrDefault(SettingKeys.SearchConsoleProperty),
    };
}

/// <summary>What happened to the website rebuild after a change.</summary>
public record SaveResult(object Item, string SiteRebuild);
