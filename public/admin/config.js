/*
 * Where the dashboard finds the blog API (api/Oversight.Blogs.Api).
 * On the live site that is the Oversight server; while developing locally it is
 * the API started with `dotnet run` on port 5085.
 */
window.OVERSIGHT_BLOG_API =
  location.hostname === 'localhost' || location.hostname === '127.0.0.1'
    ? 'http://localhost:5085'
    : 'https://api.oversight-sa.com';
