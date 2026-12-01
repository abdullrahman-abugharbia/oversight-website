import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

/**
 * The dashboard lives in public/admin as plain static pages. GitHub Pages
 * serves /admin/ from admin/index.html, but the dev server would hand that URL
 * to the React app (and its 404 page). Point folder URLs under /admin at their
 * index.html in dev so it behaves like production.
 */
const adminFolders = (): Plugin => ({
  name: 'admin-folder-index',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (req.url) {
        const [pathname, query = ''] = req.url.split('?');
        if (pathname === '/admin' || (pathname.startsWith('/admin/') && pathname.endsWith('/'))) {
          req.url = `${pathname.replace(/\/?$/, '/')}index.html${query ? `?${query}` : ''}`;
        }
      }
      next();
    });
  },
});

/**
 * Draft blog posts are hidden in production by src/blog/posts.ts, but their
 * text would still ship inside the public JS bundle. Empty them at build time
 * so an unpublished draft never leaves the repository.
 */
const stripBlogDrafts = (): Plugin => ({
  name: 'strip-blog-drafts',
  apply: 'build',
  enforce: 'pre',
  transform(code, id) {
    if (!/[\\/]content[\\/]blog[\\/][^\\/]+\.json$/.test(id)) return null;
    try {
      if (JSON.parse(code).draft === true) return { code: '{"draft": true}', map: null };
    } catch {
      /* invalid JSON — let Vite's JSON plugin report it */
    }
    return null;
  },
});

export default defineConfig({
  plugins: [adminFolders(), stripBlogDrafts(), react()],
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  server: { port: 5180, open: false },
})
