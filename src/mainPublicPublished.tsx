import { StrictMode } from 'react';
import { root } from './boot';
import { PublicPage } from './components/PublicPage';
import { publicPageReader } from './sync/publicDatabase';

// Published-site entry point for signed-out public board pages (`p/index.html`, job 378).
// Uses an unauthenticated in-memory Firestore instance (no firebase/auth, no localStorage).
root.render(
  <StrictMode>
    <PublicPage reader={publicPageReader()} />
  </StrictMode>,
);
