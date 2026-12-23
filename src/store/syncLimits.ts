// Apart from sync.ts, which comes down only once someone is signed in: what the sign-in screen's
// download needs of it (job 169; e2e/published-speed.spec.ts holds its size).

/** Wait this long after the last board change before uploading, so typing isn't sent on every key. */
export const SYNC_DELAY = 800;

/**
 * The most characters the online rules accept for the saved boards.
 * simple: copied from `boardText` in firestore.rules (900000), and must match it; change both together
 * (a unit test checks). Firestore's own 1 MiB per document (counted in bytes) isn't checked here.
 */
export const ONLINE_LIMIT = 900_000;

/** Whether `data` is longer than `limit` counted as the rules count it: in characters, so an emoji is one (`.length` is never below that count, so most text skips the count). */
export const overLimit = (data: string, limit = ONLINE_LIMIT) => data.length > limit && [...data].length > limit;
