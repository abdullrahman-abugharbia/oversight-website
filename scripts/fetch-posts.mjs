/*
 * Pull the published blog posts from the Oversight blog API before building.
 *
 * Posts are written in the dashboard (/admin) and stored in the oversight-blogs
 * database on the Oversight server. The website itself stays fully static: this
 * script downloads the posts once, at build time, and writes them into
 * content/blog/*.json in the same shape the rest of the build already reads
 * (src/blog/posts.ts bundles them, scripts/spa-fallback.mjs pre-renders them).
 * Visitors never call the API, so the blog keeps working even if the server is down.
 *
 * Set BLOG_API_URL (a GitHub Actions repository variable) to turn it on, for
 * example https://api.oversight-sa.com. Without it — on a developer's machine —
 * the build uses whatever is already in content/blog.
 *
 * If the API is set but cannot be reached, the build FAILS on purpose. Building
 * without posts would publish a site with an empty blog; failing keeps the
 * currently deployed site as it is.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

const api = (process.env.BLOG_API_URL ?? '').trim().replace(/\/+$/, '');
const DIR = 'content/blog';

if (!api) {
  console.log('[fetch-posts] BLOG_API_URL not set — using the posts in content/blog');
  process.exit(0);
}

let body;
try {
  const res = await fetch(`${api}/api/posts`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  body = await res.json();
  if (!body?.status || !Array.isArray(body.data)) throw new Error(body?.messages ?? 'unexpected response');
} catch (err) {
  console.error(`[fetch-posts] could not load posts from ${api}/api/posts: ${err.message}`);
  process.exit(1);
}

mkdirSync(DIR, { recursive: true });
for (const f of readdirSync(DIR)) if (f.endsWith('.json')) rmSync(`${DIR}/${f}`);

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
let written = 0;
for (const p of body.data) {
  if (!SLUG.test(p.slug ?? '')) {
    console.warn(`[fetch-posts] skipped "${p.slug}": not a valid URL slug`);
    continue;
  }
  const file = {
    url_slug: p.slug,
    draft: false,
    date: p.publishedAt,
    cover: p.coverUrl ?? '',
    cover_alt: p.coverAlt ?? '',
    title_ar: p.titleAr ?? '',
    description_ar: p.descriptionAr ?? '',
    body_ar: p.bodyAr ?? '',
    title_en: p.titleEn ?? '',
    description_en: p.descriptionEn ?? '',
    body_en: p.bodyEn ?? '',
  };
  writeFileSync(`${DIR}/${p.slug}.json`, `${JSON.stringify(file, null, 2)}\n`);
  written++;
}

console.log(`[fetch-posts] wrote ${written} published post(s) from ${api}`);
