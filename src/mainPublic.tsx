import { StrictMode } from 'react';
import { root } from './boot';
import { PublicPage } from './components/PublicPage';
import { devPublicReader } from './sync/demo';

// Entry point for the dedicated signed-out public board page (`p/index.html`, job 378).
// In `npm run dev` / tests it reads from the dev server's pretend public server;
// on the published site (`VITE_SYNC=on`) vite.config.ts swaps this to `mainPublicPublished.tsx`
// so dev never bundles Firebase and production never bundles dev code.
root.render(
  <StrictMode>
    <PublicPage reader={devPublicReader()} />
  </StrictMode>,
);
