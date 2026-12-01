/**
 * Blog posts.
 *
 * Each post is one JSON file in /content/blog, written by the admin dashboard
 * (Sveltia CMS, /admin) as a commit to the repository. The file name is the
 * post's URL: content/blog/my-post.json is served at /blog/my-post.
 *
 * Posts are written in the dashboard (/admin) and stored by the blog API
 * (api/Oversight.Blogs.Api) in the oversight-blogs database. Publishing asks
 * GitHub to rebuild the site; scripts/fetch-posts.mjs then downloads the
 * published posts into content/blog, and they are bundled here. Visitors never
 * call the API.
 *
 * scripts/spa-fallback.mjs reads the same files to pre-build each post's HTML
 * and its sitemap entry. Keep the field names and the draft rule in step.
 */

import { Marked } from 'marked';
import type { Lang } from '@/i18n/LanguageProvider';

/** The file as the CMS writes it. English fields are optional. */
interface RawPost {
  draft?: boolean;
  date?: string;
  cover?: string;
  cover_alt?: string;
  title_ar?: string;
  description_ar?: string;
  body_ar?: string;
  title_en?: string;
  description_en?: string;
  body_en?: string;
}

export interface Post {
  slug: string;
  draft: boolean;
  date: Date;
  cover: string;
  coverAlt: string;
  raw: RawPost;
}

export interface LocalizedPost {
  slug: string;
  draft: boolean;
  date: Date;
  cover: string;
  coverAlt: string;
  title: string;
  description: string;
  /** Rendered HTML. Authored by the site owner in the CMS, not by visitors. */
  html: string;
  /** The language the text is actually in — Arabic when English is missing. */
  lang: Lang;
}

/**
 * Markdown renderer. Raw HTML typed into a post is shown as text, not run:
 * posts come from the dashboard's database, and a stolen dashboard login must
 * not be able to put scripts on the public site.
 */
const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/**
 * Links and images may only point to web addresses, email, phone or a path on
 * this site. Anything else (javascript:, data:, vbscript:…) becomes "#".
 * Control characters and spaces are stripped first, as browsers ignore them
 * inside a scheme ("java\tscript:" still runs).
 */
const isSafeUrl = (href: string) => {
  const url = href.replace(/[\u0000- ]/g, '');
  return !/^[a-z][a-z0-9+.-]*:/i.test(url) || /^(https?|mailto|tel):/i.test(url);
};
const markdown = new Marked({
  renderer: { html: ({ text }) => escapeHtml(text) },
  walkTokens: (token) => {
    if ((token.type === 'link' || token.type === 'image') && !isSafeUrl(token.href)) token.href = '#';
  },
});

const files = import.meta.glob<RawPost>('/content/blog/*.json', { eager: true, import: 'default' });

function slugFromPath(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).replace(/\.json$/, '');
}

const all: Post[] = Object.entries(files)
  .map(([path, raw]) => ({
    slug: slugFromPath(path),
    draft: raw.draft === true,
    date: new Date(raw.date ?? 0),
    cover: raw.cover ?? '',
    coverAlt: raw.cover_alt ?? '',
    raw,
  }))
  // A post needs at least an Arabic title and body to be shown.
  .filter((p) => p.raw.title_ar?.trim() && p.raw.body_ar?.trim())
  .sort((a, b) => b.date.getTime() - a.date.getTime());

/**
 * Drafts are visible in `npm run dev` (marked as drafts) so they can be
 * previewed locally, and never in a production build.
 */
export const posts: Post[] = import.meta.env.DEV ? all : all.filter((p) => !p.draft);

export const hasPosts = posts.length > 0;

export function findPost(slug: string): Post | undefined {
  return posts.find((p) => p.slug === slug);
}

/** Picks the requested language, falling back to Arabic for any missing field. */
export function localize(post: Post, lang: Lang): LocalizedPost {
  const r = post.raw;
  const useEn = lang === 'en' && !!r.title_en?.trim() && !!r.body_en?.trim();
  const title = (useEn ? r.title_en : r.title_ar) ?? '';
  const description = ((useEn ? r.description_en : r.description_ar) ?? '').trim();
  const body = (useEn ? r.body_en : r.body_ar) ?? '';

  return {
    slug: post.slug,
    draft: post.draft,
    date: post.date,
    cover: post.cover,
    coverAlt: post.coverAlt || title,
    title,
    description,
    html: markdown.parse(body, { async: false }) as string,
    lang: useEn ? 'en' : 'ar',
  };
}

export function formatDate(date: Date, lang: Lang): string {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-gregory' : 'en-GB', {
    dateStyle: 'long',
  }).format(date);
}
