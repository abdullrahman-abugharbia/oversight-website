# Oversight dashboard and blog

The dashboard is at **https://oversight-sa.com/admin/**. The client signs in with an email and password and gets three tabs:

| Tab | What it does |
|---|---|
| **المقالات** (Posts) | Write, edit, publish or delete blog posts, with a cover image and images inside the text. Arabic is required; English is optional. |
| **أداء الموقع** (Performance) | Shows a Looker Studio report of Google Analytics 4 and Search Console data, plus quick links to each Google tool. |
| **الإعدادات** (Settings) | The Looker Studio report link, password change, and a manual "rebuild the website" button. |

## How it fits together

```
oversight-sa.com/admin  ──sign in, save posts──▶  api.oversight-sa.com  ──▶  SQL Server: oversight-blogs
   (GitHub Pages)                                  (Oversight server, IIS)
                                                          │
                                   after a published change, asks GitHub to rebuild
                                                          ▼
                        GitHub Actions: downloads published posts → pre-builds /blog pages → deploys
```

- **Visitors never call the API.** The blog pages are plain HTML built by GitHub Actions, so the blog stays up even if the server is down.
- **The API** is `api/Oversight.Blogs.Api`, an ASP.NET Core (.NET 6) app with EF Core and SQL Server. It uses the same stack, versions and `{ status, data, messages, code }` response shape as the Inspectex API. It runs as its own IIS site with its **own database, `oversight-blogs`**. It doesn't touch the Inspectex database or sites.
- **Publishing:** saving a published post sends a `repository_dispatch` (`blog-updated`) to this repo. [deploy.yml](.github/workflows/deploy.yml) then runs, [scripts/fetch-posts.mjs](scripts/fetch-posts.mjs) downloads the posts from `BLOG_API_URL`, and the build pre-renders them. The post is live in about two minutes. If the API can't be reached, the build fails on purpose and the live site stays as it was.
- **Drafts** stay in the database and never reach the website.
- **SEO:** each post gets its own HTML page with title, description, canonical URL, sharing tags and `BlogPosting` data, plus an entry in `sitemap.xml`.
- **Safety:** raw HTML typed into a post is shown as text, never run. Uploads must really be JPG, PNG, WebP or GIF, 5 MB at most. Five wrong passwords lock that email for 15 minutes. Only `oversight-sa.com` may call the API from a browser.

## Putting it live (once)

Build the server package (from the repo root):

```powershell
powershell -ExecutionPolicy Bypass -File api\build-deploy.ps1
```

It writes a zip, `DEPLOY-…bat`, `ROLLBACK-…bat` and a `README-…txt` to `C:\Users\ONE BY ONE\Desktop\anas\deploy`. The README has the server steps:

1. Copy the files to the server and double-click the DEPLOY `.bat`. It creates the database, the IIS site and the first dashboard account, and shows that account's password once.
2. Create a GitHub fine-grained token (this repo only, **Contents: read and write**) and give it to the deploy script so the API can trigger rebuilds.
3. DNS: add an `A` record `api` → `37.224.22.17`. Then run win-acme on the server to add HTTPS to `api.oversight-sa.com`.
4. On GitHub, go to this repo → **Settings → Secrets and variables → Actions → Variables** and add `BLOG_API_URL` = `https://api.oversight-sa.com`.

Until step 4, the build uses the files in `content/blog` (currently one sample **draft**, which never gets published).

## Google tools (Performance tab)

The owner signs in to the dashboard, then opens **Performance**. Each tool button (Analytics, Search Console, Tag Manager, Looker Studio) goes through Google's own account chooser (`accounts.google.com/AccountChooser?continue=…`). The owner picks or signs in to **their own Google account** on Google's page, then lands on the Oversight property. No Google password or token passes through the dashboard or the API.

To make the buttons land on the Oversight property instead of each tool's home page, fill in **Settings → حساب جوجل وأدوات الموقع**:

| Field | Where to find it |
|---|---|
| Google account email | The owner's Google account. It's pre-filled on Google's sign-in page. |
| GA4 Property ID | Analytics → Admin → Property details. A number, not `G-L4L7L8HPFY`. |
| Search Console property type | Domain (`sc-domain:oversight-sa.com`) or URL prefix (`https://oversight-sa.com/`), as shown in Search Console's property picker. |
| Tag Manager account and container IDs | Open container `GTM-KJX2T2TK` and paste the browser address. The dashboard keeps the numbers from `accounts/<n>/containers/<n>`. |
| Looker Studio report link | See below. |

Every field is optional. An empty one makes that button open the tool's home page instead.

### Connecting the performance report

1. In [Looker Studio](https://lookerstudio.google.com/), create a report with two data sources: **Google Analytics** (`G-L4L7L8HPFY`) and **Search Console** (`oversight-sa.com`).
2. Add charts: visitors over time, top `/blog/` pages, and top Google search queries with clicks.
3. Go to **File → Embed report → Enable embedding**. Share the report only with the client's Google account, never with "anyone with the link".
4. Paste the report link in **Dashboard → Settings**.

## Developing locally

You need SQL Server LocalDB (installed with Visual Studio) and the .NET SDK.

```powershell
cd api\Oversight.Blogs.Api
dotnet run -- migrate
```

```powershell
$env:OVERSIGHT_ADMIN_PASSWORD = "choose-a-local-password"; dotnet run -- create-admin you@example.com
```

```powershell
dotnet run --urls http://localhost:5085
```

Then run `npm run dev` in the repo root and open http://localhost:5180/admin/. On localhost, [public/admin/config.js](public/admin/config.js) points the dashboard at port 5085.

To build the site from the local API instead of `content/blog`: `$env:BLOG_API_URL = "http://localhost:5085"; npm run build`. This overwrites `content/blog` with what the API returns.

Schema changes: edit `Data/Entities.cs`, then run `dotnet tool restore` and `dotnet tool run dotnet-ef migrations add <Name> --output-dir Data/Migrations` in `api/Oversight.Blogs.Api`. The deploy script applies migrations on the server.

## API endpoints

| Method | Path | Who |
|---|---|---|
| GET | `/api/posts`, `/api/posts/{slug}` | public (published only; used by the build) |
| POST | `/api/auth/login` | public |
| GET | `/api/auth/me` · POST `/api/auth/change-password` | signed in |
| GET, POST | `/api/admin/posts` · GET, PUT, DELETE `/api/admin/posts/{id}` | signed in |
| POST | `/api/admin/posts/rebuild` | signed in |
| POST | `/api/admin/uploads` (multipart `file`) | signed in |
| GET, PUT | `/api/admin/settings` | signed in |
| GET | `/health` | public |
