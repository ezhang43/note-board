import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, reauthenticateWithPopup, signInWithPopup, signOut, type User } from 'firebase/auth';
import { dropAccess, keepAccess, readAccess } from '../model/calendar';
import { dropCopyUnlessFor } from '../model/calendarCopy';
import { dropAiKeyUnlessFor } from '../model/aiKey';
import { dropAiLabelsUnlessFor } from '../model/aiLabelsName';
import { AUTH_DOMAIN, FIREBASE_CONFIG } from './firebaseProject';

// Sign-in only, so the sign-in screen downloads no more of Firebase than it needs (job 169); the
// database (Firestore) is in ./database, loaded once someone is signed in.

export const app = initializeApp({ ...FIREBASE_CONFIG, authDomain: AUTH_DOMAIN });

const auth = getAuth(app);

export type { User };

export function watchUser(onChange: (user: User | null) => void) {
  return onAuthStateChanged(auth, (user) => {
    // Every sign-out or change of person drops the calendar access kept on this device (jobs 103,
    // 107), here because this is loaded at start, before the calendar ever shows (on a phone, in the
    // ⋯ sheet). Firebase tells every tab of the browser, so a sign-out in one drops it in all.
    const uid = user?.uid ?? null;
    readAccess(() => localStorage, uid);
    // simple: moves a copy kept for the tab before job 107 to the device (same checks: same person,
    // over a minute left), so nobody connected is asked again; can go after 2026-11-19.
    const old = readAccess(() => sessionStorage, uid);
    dropAccess(() => sessionStorage);
    if (old) keepAccess(() => localStorage, old);
    // And the copy of their calendar events kept on the device (owner decision, 2027-01-02).
    dropCopyUnlessFor(() => localStorage, uid);
    // The same for the person's own AI key (job 12b), in both storages; the device's AI model and limit stay.
    dropAiKeyUnlessFor([() => localStorage, () => sessionStorage], uid);
    // And the Sort with AI labels kept on the device (code review, 2026-11-15): kept for the same person.
    dropAiLabelsUnlessFor(() => localStorage, uid);
    onChange(user);
  });
}

export function signInWithGoogle() {
  return signInWithPopup(auth, new GoogleAuthProvider());
}

export function signOutUser() {
  return signOut(auth);
}

/** The person signed in now, if any. */
export const currentUser = () => auth.currentUser;

/**
 * Asks Google to confirm it is still `user` (Firebase only deletes an account signed in to
 * recently). Call it straight from a click, so the browser allows the Google window.
 */
export function confirmSignIn(user: User) {
  const provider = new GoogleAuthProvider();
  if (user.email) provider.setCustomParameters({ login_hint: user.email });
  return reauthenticateWithPopup(user, provider);
}
