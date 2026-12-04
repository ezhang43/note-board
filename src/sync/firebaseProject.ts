// The Firebase project's config, in one place: the app signs in with it (firebase.ts), the public
// page reads Firestore with it (publicDatabase.ts), and the Content Security Policy lets its
// sign-in frame open (scripts/csp.ts). No Firebase code here, so the build's config can read it.
export const AUTH_DOMAIN = 'note-board-a672a.firebaseapp.com';

// Not secret: these only say which Firebase project to talk to. The rules in
// firestore.rules decide who may read or write the board.
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBHun-34SrmkErUqS25OJax0JCzl2xe4Wo',
  authDomain: AUTH_DOMAIN,
  projectId: 'note-board-a672a',
  storageBucket: 'note-board-a672a.firebasestorage.app',
  messagingSenderId: '1016497512471',
  appId: '1:1016497512471:web:8b68c1ed7d063aa39cbc52',
} as const;
