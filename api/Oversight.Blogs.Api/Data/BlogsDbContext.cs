using Microsoft.EntityFrameworkCore;

namespace Oversight.Blogs.Api.Data;

/// <summary>The oversight-blogs database. Separate from the Inspectex database on purpose.</summary>
public class BlogsDbContext : DbContext
{
    public BlogsDbContext(DbContextOptions<BlogsDbContext> options) : base(options) { }

    public DbSet<Post> Posts => Set<Post>();
    public DbSet<AdminUser> AdminUsers => Set<AdminUser>();
    public DbSet<Setting> Settings => Set<Setting>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Post>(e =>
        {
            e.HasIndex(p => p.Slug).IsUnique();
            e.HasIndex(p => new { p.IsDraft, p.PublishedAt });
            e.Property(p => p.Slug).HasMaxLength(120);
            e.Property(p => p.CoverUrl).HasMaxLength(500);
            e.Property(p => p.CoverAlt).HasMaxLength(300);
            e.Property(p => p.TitleAr).HasMaxLength(200);
            e.Property(p => p.DescriptionAr).HasMaxLength(400);
            e.Property(p => p.TitleEn).HasMaxLength(200);
            e.Property(p => p.DescriptionEn).HasMaxLength(400);
        });

        b.Entity<AdminUser>(e =>
        {
            e.HasIndex(u => u.Email).IsUnique();
            e.Property(u => u.Email).HasMaxLength(256);
            e.Property(u => u.Name).HasMaxLength(120);
            e.Property(u => u.PasswordHash).HasMaxLength(500);
        });

        b.Entity<Setting>(e =>
        {
            e.HasKey(s => s.Key);
            e.Property(s => s.Key).HasMaxLength(100);
        });
    }
}
