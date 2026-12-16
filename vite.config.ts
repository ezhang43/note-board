import { defineConfig } from 'vitest/config';
import { loadEnv, searchForWorkspaceRoot } from 'vite';
import { existsSync, realpathSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { devCollabPlugin } from './src/sync/devServer.ts';
import { devCalendarPlugin } from './src/calendar/devServer.ts';
import { goatcounter } from './scripts/goatcounter.ts';
import { csp } from './scripts/csp.ts';

export default defineConfig(({ command, isPreview, mode }) => ({
  // GitHub Pages serves the site from /note-board/; dev and tests stay at /.
  base: command === 'build' || isPreview ? '/note-board/' : '/',
  // A pretend sharing server and a pretend Google Calendar, for `npm run dev` only (?demo-user=Alice).
  plugins: [
    react(),
    devCollabPlugin(),
    devCalendarPlugin(),
    goatcounter(),
    // The Content Security Policy on every page (job 11); runs last, so it sees GoatCounter's loader.
    csp(),
    // Public read-only pages (/p/) get an X-Robots-Tag: noindex, nofollow response header on the
    // Vite dev and preview servers. GitHub Pages cannot send custom HTTP headers, so production
    // relies on the page's static <meta name="robots" content="noindex, nofollow"> tag (job 378).
    {
      name: 'public-page-noindex',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const path = (req.url ?? '').split('?')[0];
          if (path === '/p' || path === '/p/' || path.startsWith('/p/')) {
            res.setHeader('X-Robots-Tag', 'noindex, nofollow');
          }
          next();
        });
      },
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          const path = (req.url ?? '').split('?')[0];
          if (path === '/p' || path === '/p/' || path.startsWith('/p/') || path === '/note-board/p' || path.startsWith('/note-board/p/')) {
            res.setHeader('X-Robots-Tag', 'noindex, nofollow');
          }
          next();
        });
      },
    },
    // The published site (VITE_SYNC=on) starts from mainPublished.tsx (and mainPublicPublished.tsx for /p/), so its sign-in screen doesn't carry the board's code; dev and the tests start from main.tsx / mainPublic.tsx.
    {
      name: 'published-entry',
      transformIndexHtml: {
        order: 'pre',
        handler: (html: string) =>
          loadEnv(mode, process.cwd(), 'VITE_').VITE_SYNC === 'on'
            ? html.replace('/src/main.tsx', '/src/mainPublished.tsx').replace('/src/mainPublic.tsx', '/src/mainPublicPublished.tsx')
            : html,
      },
    },
  ],
  // Firebase (sign-in and sync) is about 180 KB zipped, loaded only on the published site.
  // The website pages (SPEC "Website") are built beside the app, which stays at the site's address.
  build: {
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      input: ['index.html', 'p/index.html', 'about/index.html', 'faq/index.html', 'terms/index.html', 'privacy/index.html', 'delete-account/index.html'],
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    // A worktree's node_modules can be a link to the main folder's (scripts/deps.mjs); Vite only
    // serves files inside the checkout, so files fetched by URL (the PDF worker) need its real place too.
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), ...(existsSync('node_modules') ? [realpathSync('node_modules')] : [])] },
  },
  // Each checkout keeps its own cache: worktrees share node_modules through a link (scripts/deps.mjs).
  cacheDir: '.vite',
  // pdf.js is only imported when a PDF is picked; prepared up front so `npm run dev` doesn't
  // reload the page the first time that happens.
  optimizeDeps: { include: ['pdfjs-dist'] },
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts', 'mcp/**/*.test.ts', 'calendar-helper/src/**/*.test.ts'],
    environment: 'node',
  },
}));
