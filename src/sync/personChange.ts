// Who is signed in changed: a sign-out, or another person signing in (code review 2026-11-29). session.ts says so here,
// and what keeps a person's things in memory listens (the calendar store). Kept tiny and apart, so the sign-in screen,
// which carries session.ts, doesn't also carry the code of whatever listens.

const listeners = new Set<() => void>();

/** Calls `listener` on every change of person; returns a function that stops it. */
export function onPersonChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Tells every listener that the person changed. */
export function personChanged() {
  // One that fails is logged and the rest still run: the sign-in or sign-out that tells them goes on (code review 2026-11-30).
  listeners.forEach((l) => {
    try {
      l();
    } catch (err) {
      console.error(err);
    }
  });
}
