import { initializeApp } from 'firebase/app';
import { doc, getFirestore, onSnapshot } from 'firebase/firestore';
import type { PublicPageReader } from '../store/publicPage';
import { FIREBASE_CONFIG } from './firebaseProject';

// Signed-out Firestore reader for published public pages (`p/index.html`, job 378).
// Uses its own Firebase app instance with in-memory Firestore (no firebase/auth, no IndexedDB cache)
// so a public page never signs in, never touches localStorage/IndexedDB, and never collides with
// an owner's own open app tabs.

const publicApp = initializeApp(FIREBASE_CONFIG, 'public-page');
const db = getFirestore(publicApp);

export function publicPageReader(): PublicPageReader {
  return {
    watchPublic(pid, onChange, onError) {
      return onSnapshot(
        doc(db, 'published', pid),
        (snap) => {
          if (!snap.exists()) return onChange(null);
          const data = snap.data().data;
          onChange(typeof data === 'string' ? { data } : null);
        },
        onError,
      );
    },
  };
}
