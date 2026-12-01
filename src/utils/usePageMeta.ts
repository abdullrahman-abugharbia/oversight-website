import { useEffect } from 'react';

const SITE = 'https://oversight-sa.com';

function metaTag(selector: string, create: () => HTMLElement): HTMLElement {
  let el = document.head.querySelector<HTMLElement>(selector);
  if (!el) {
    el = create();
    document.head.appendChild(el);
  }
  return el;
}

/**
 * Sets the document title, meta description and canonical URL while a page is
 * mounted, and puts the previous values back when it unmounts.
 *
 * The pre-built blog HTML (scripts/spa-fallback.mjs) already carries these for
 * the first load; this keeps them right when a visitor navigates inside the app.
 */
export function usePageMeta(title: string, description: string, path: string) {
  useEffect(() => {
    const prevTitle = document.title;

    const desc = metaTag('meta[name="description"]', () => {
      const m = document.createElement('meta');
      m.setAttribute('name', 'description');
      return m;
    });
    const prevDesc = desc.getAttribute('content');

    const canonical = metaTag('link[rel="canonical"]', () => {
      const l = document.createElement('link');
      l.setAttribute('rel', 'canonical');
      return l;
    });
    const prevCanonical = canonical.getAttribute('href');

    document.title = title;
    if (description) desc.setAttribute('content', description);
    canonical.setAttribute('href', SITE + path);

    return () => {
      document.title = prevTitle;
      if (prevDesc !== null) desc.setAttribute('content', prevDesc);
      if (prevCanonical !== null) canonical.setAttribute('href', prevCanonical);
      else canonical.remove();
    };
  }, [title, description, path]);
}
