/*
 * Give every route a real file in dist/, and make dist/404.html the app shell.
 *
 * GitHub Pages is a static file server with no rewrite rules. It resolves
 * /contact by looking for a file at that path, finds none, and serves its 404.
 * Only "/" works; every deep link and every refresh away from the home page
 * breaks — including the /contact link now used by every CTA on the site.
 *
 * Pages serves 404.html for any unmatched path, so making it the app shell lets
 * React Router read the URL and render the right page. That alone still answers
 * with HTTP status 404, though: visitors never notice, but Google treats the
 * page as missing and Search Console reports it as "Not found (404)".
 *
 * Pages also serves /about from about.html with status 200, so each known route
 * gets its own copy of the shell. Keep ROUTES in step with the <Route> paths in
 * src/App.tsx; unknown paths still fall through to 404.html and its 404 status.
 *
 * BLOG. Every published post in content/blog becomes dist/blog/<slug>.html,
 * and the list becomes dist/blog/index.html (served at /blog/). These are not
 * bare copies of the shell: each carries the post's own <title>, description,
 * canonical URL, social-preview tags, BlogPosting structured data, and the
 * article text itself inside #root. Search engines get a complete page without
 * running JavaScript; React then mounts and replaces #root as usual. Keep the
 * field names and the draft rule in step with src/blog/posts.ts.
 *
 * dist/sitemap.xml is built from the same lists, so a route or post added here
 * is also submitted to search engines. public/robots.txt points crawlers at it.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Marked } from 'marked';

const SITE = 'https://oversight-sa.com';
const ROUTES = ['about', 'services', 'work', 'contact', 'privacy-policy'];
const BLOG_DIR = 'content/blog';

const shellPath = 'dist/index.html';

if (!existsSync(shellPath)) {
  console.error(`[spa-fallback] ${shellPath} is missing — did vite build run?`);
  process.exit(1);
}

for (const target of ['404', ...ROUTES]) {
  copyFileSync(shellPath, `dist/${target}.html`);
  console.log(`[spa-fallback] wrote dist/${target}.html`);
}

/* ------------------------------------------------------------------ blog */

const shell = readFileSync(shellPath, 'utf8');

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const absolute = (url) => (!url ? '' : /^https?:\/\//.test(url) ? url : SITE + (url.startsWith('/') ? url : `/${url}`));

// Raw HTML inside a post is printed as text, same as in src/blog/posts.ts.
// Links and images may only use http(s), mailto, tel or a site path (same rule as src/blog/posts.ts).
const isSafeUrl = (href) => {
  const url = href.replace(/[\u0000- ]/g, '');
  return !/^[a-z][a-z0-9+.-]*:/i.test(url) || /^(https?|mailto|tel):/i.test(url);
};
const markdown = new Marked({
  renderer: { html: ({ text }) => esc(text) },
  walkTokens: (token) => {
    if ((token.type === 'link' || token.type === 'image') && !isSafeUrl(token.href)) token.href = '#';
  },
});

const formatDate = (d) => new Intl.DateTimeFormat('ar-SA-u-ca-gregory', { dateStyle: 'long' }).format(d);

function loadPosts() {
  if (!existsSync(BLOG_DIR)) return [];
  return readdirSync(BLOG_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((file) => {
      const raw = JSON.parse(readFileSync(`${BLOG_DIR}/${file}`, 'utf8'));
      return { slug: file.replace(/\.json$/, ''), raw, date: new Date(raw.date ?? 0) };
    })
    .filter(({ slug, raw }) => {
      if (raw.draft === true) return false;
      if (!raw.title_ar?.trim() || !raw.body_ar?.trim()) {
        console.warn(`[spa-fallback] skipped blog/${slug}: needs an Arabic title and body`);
        return false;
      }
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
        console.warn(`[spa-fallback] skipped blog/${slug}: file name must be lowercase-with-dashes`);
        return false;
      }
      return true;
    })
    .sort((a, b) => b.date - a.date);
}

/** The shell with this page's head tags and #root content swapped in. */
function page({ title, description, path, image, type = 'website', jsonLd, body }) {
  const url = SITE + path;
  const head = [
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:type" content="${type}" />`,
    `<meta property="og:site_name" content="أوفرسايت Oversight" />`,
    `<meta property="og:locale" content="ar_SA" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    image ? `<meta property="og:image" content="${esc(image)}" />` : '',
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />`,
    jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : '',
  ]
    .filter(Boolean)
    .map((t) => `    ${t}`)
    .join('\n');

  let html = shell
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(description)}" />`)
    .replace('</head>', `${head}\n  </head>`)
    .replace('<div id="root"></div>', `<div id="root">${body}</div>`);

  if (!html.includes(esc(title)) || !html.includes(body.slice(0, 40))) {
    throw new Error(`[spa-fallback] could not inject ${path} into the shell — has index.html changed?`);
  }
  return html;
}

const posts = loadPosts();

if (posts.length > 0) {
  mkdirSync('dist/blog', { recursive: true });

  for (const { slug, raw, date } of posts) {
    const title = `${raw.title_ar.trim()} | أوفرسايت`;
    const description = (raw.description_ar ?? '').trim();
    const image = absolute(raw.cover);
    const body = `<article class="post"><div class="container post__inner">
<a class="post__back" href="/blog/">كل المقالات</a>
<header class="post__head"><time class="post__date" datetime="${date.toISOString()}">${formatDate(date)}</time>
<h1 class="post__title">${esc(raw.title_ar.trim())}</h1>${description ? `<p class="post__lead">${esc(description)}</p>` : ''}</header>
${raw.cover ? `<figure class="post__cover"><img src="${esc(raw.cover)}" alt="${esc(raw.cover_alt || raw.title_ar)}" /></figure>` : ''}
<div class="post__body prose">${markdown.parse(raw.body_ar)}</div>
</div></article>`;

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: raw.title_ar.trim(),
      description,
      datePublished: date.toISOString(),
      inLanguage: 'ar',
      mainEntityOfPage: `${SITE}/blog/${slug}`,
      ...(image ? { image } : {}),
      author: { '@type': 'Organization', name: 'Oversight أوفرسايت', url: SITE },
      publisher: { '@type': 'Organization', name: 'Oversight أوفرسايت', url: SITE },
    };

    writeFileSync(
      `dist/blog/${slug}.html`,
      page({ title, description, path: `/blog/${slug}`, image, type: 'article', jsonLd, body }),
    );
    console.log(`[spa-fallback] wrote dist/blog/${slug}.html`);
  }

  const list = posts
    .map(
      ({ slug, raw, date }) =>
        `<li><a href="/blog/${slug}"><h2>${esc(raw.title_ar.trim())}</h2></a><time datetime="${date.toISOString()}">${formatDate(date)}</time>${
          raw.description_ar ? `<p>${esc(raw.description_ar.trim())}</p>` : ''
        }</li>`,
    )
    .join('');

  writeFileSync(
    'dist/blog/index.html',
    page({
      title: 'المدونة | أوفرسايت للفحص الهندسي',
      description:
        'مقالات ونصائح هندسية من أوفرسايت حول فحص المباني، كشف التسربات، العزل الحراري، ومطابقة كود البناء السعودي.',
      path: '/blog/',
      body: `<section class="container"><h1>المدونة</h1><ul>${list}</ul></section>`,
    }),
  );
  console.log(`[spa-fallback] wrote dist/blog/index.html (${posts.length} posts)`);
} else {
  console.log('[spa-fallback] no published blog posts — /blog is left out of the build and sitemap');
}

/* --------------------------------------------------------------- sitemap */

const urls = [
  ...['', ...ROUTES].map((route) => ({ loc: `${SITE}/${route}` })),
  ...(posts.length
    ? [
        { loc: `${SITE}/blog/`, lastmod: posts[0].date },
        ...posts.map(({ slug, date }) => ({ loc: `${SITE}/blog/${slug}`, lastmod: date })),
      ]
    : []),
];

writeFileSync(
  'dist/sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(({ loc, lastmod }) =>
    lastmod && lastmod.getTime() > 0
      ? `  <url><loc>${loc}</loc><lastmod>${lastmod.toISOString().slice(0, 10)}</lastmod></url>`
      : `  <url><loc>${loc}</loc></url>`,
  )
  .join('\n')}
</urlset>
`,
);
console.log('[spa-fallback] wrote dist/sitemap.xml');
