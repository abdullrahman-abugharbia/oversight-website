namespace Oversight.Blogs.Api.Data;

/// <summary>A blog post. Arabic is required; English is optional and falls back to Arabic on the site.</summary>
public class Post
{
    public int Id { get; set; }

    /// <summary>The URL: oversight-sa.com/blog/{Slug}. Lowercase letters, digits and dashes.</summary>
    public string Slug { get; set; } = "";

    public bool IsDraft { get; set; } = true;
    public DateTime PublishedAt { get; set; }

    public string? CoverUrl { get; set; }
    public string? CoverAlt { get; set; }

    public string TitleAr { get; set; } = "";
    public string? DescriptionAr { get; set; }
    /// <summary>Markdown.</summary>
    public string BodyAr { get; set; } = "";

    public string? TitleEn { get; set; }
    public string? DescriptionEn { get; set; }
    public string? BodyEn { get; set; }

    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

/// <summary>A person who can sign in to the dashboard.</summary>
public class AdminUser
{
    public int Id { get; set; }
    public string Email { get; set; } = "";
    public string Name { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public DateTime CreatedAt { get; set; }
    public DateTime? LastLoginAt { get; set; }
}

/// <summary>Dashboard settings as key/value pairs (for example the Looker Studio report link).</summary>
public class Setting
{
    public string Key { get; set; } = "";
    public string? Value { get; set; }
}

public static class SettingKeys
{
    public const string LookerStudioUrl = "LookerStudioUrl";
    public const string GoogleAccountEmail = "GoogleAccountEmail";
    public const string GaPropertyId = "GaPropertyId";
    public const string GtmAccountId = "GtmAccountId";
    public const string GtmContainerId = "GtmContainerId";
    public const string SearchConsoleProperty = "SearchConsoleProperty";

    public static readonly string[] All =
    {
        LookerStudioUrl, GoogleAccountEmail, GaPropertyId, GtmAccountId, GtmContainerId, SearchConsoleProperty,
    };
}
