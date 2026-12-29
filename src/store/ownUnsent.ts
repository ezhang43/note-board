import type { Saves } from '../model/saves';
import { readWorkspace, serializeWorkspace, type Workspace } from '../model/workspace';

// Changes to a person's own boards that aren't online yet, kept on the device (launch review, owner
// yes 2026-12-23), so an edit made offline or just before the page closed is combined with the
// online boards when the app opens again. Each open page keeps its own, so two tabs never write over
// each other's. Only what changed is kept, as it was before (`base`) and as it is now (`mine`).

/** Every page's unsent changes for account `uid` start with this. */
export const unsentKey = (uid: string) => `note-board:own-unsent:${uid}:`;

/** Which save a version online holds, by the page that made it: `n` only goes up (see Saves). */
export interface SaveId {
  client: string;
  n: number;
}
/** Boards sent as save `n`, whose answer never came. `until`: the next save after it, when that one's boards aren't kept. */
export interface Tried {
  n: number;
  ws: Workspace;
  until?: number;
}
export const landed = (saves: Saves | undefined, save: SaveId) => (saves?.[save.client] ?? 0) >= save.n;

export interface Unsent extends SaveId {
  /** Where it is kept. */
  key: string;
  at: number;
  /** Null: nothing was online yet. */
  base: Workspace | null;
  mine: Workspace;
  /** Saves on their way when this was kept: if one got in, that is what `mine` counts from. */
  tried: Tried[];
}

export interface UnsentStore {
  /** Left by pages since closed, oldest first (a page still open, in `live`, sends its own). */
  left(live?: ReadonlySet<string>): Unsent[];
  /** Keeps this page's; false when the device's storage is full or blocked. */
  keep(n: number, base: Workspace | null, mine: Workspace, tried?: Tried[]): boolean;
  /** This page's are online up to save `n` (or all of them, left out). */
  sent(n?: number): void;
  drop(keys: string[]): void;
}

type Place = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

export function unsentStore(storage: Place, uid: string, client: string): UnsentStore {
  // Its own for each start of the sync, so one starting again on the same page finds what it left.
  const own = `${unsentKey(uid)}${client}:${Math.random().toString(36).slice(2)}`;
  let ownN = 0;
  const safely = <T>(fn: () => T, otherwise: T): T => {
    try {
      return fn();
    } catch {
      return otherwise; // storage full or blocked
    }
  };
  return {
    left: (live = new Set()) =>
      safely(() => {
        const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? '').filter((k) => k.startsWith(unsentKey(uid)) && k !== own);
        return keys
          .flatMap((key): Unsent[] => {
            const raw = safely(() => JSON.parse(storage.getItem(key) ?? 'null') as { client?: unknown; n?: unknown; at?: unknown; base?: unknown; mine?: unknown; tried?: unknown } | null, null);
            if (!raw || typeof raw.client !== 'string' || typeof raw.n !== 'number' || typeof raw.mine !== 'string') return [];
            if (raw.client !== client && live.has(raw.client)) return [];
            // Saved by a newer version of the app: left for it.
            const mine = readWorkspace(raw.mine)?.ws;
            const base = raw.base === null ? null : typeof raw.base === 'string' ? readWorkspace(raw.base)?.ws : undefined;
            const tried = (Array.isArray(raw.tried) ? raw.tried : []).flatMap((t: { n?: unknown; ws?: unknown; until?: unknown } | null): Tried[] => {
              const ws = typeof t?.ws === 'string' ? readWorkspace(t.ws)?.ws : null;
              return ws && typeof t?.n === 'number' ? [{ n: t.n, ws, ...(typeof t.until === 'number' ? { until: t.until } : {}) }] : [];
            });
            return mine && base !== undefined ? [{ key, client: raw.client, n: raw.n, at: Number(raw.at) || 0, base, mine, tried }] : [];
          })
          .sort((a, b) => a.at - b.at);
      }, []),
    keep: (n, base, mine, tried = []) =>
      safely(() => {
        storage.setItem(own, JSON.stringify({ client, n, at: Date.now(), base: base && serializeWorkspace(base), mine: serializeWorkspace(mine), tried: tried.map((t) => ({ ...t, ws: serializeWorkspace(t.ws) })) }));
        ownN = n;
        return true;
      }, false),
    sent: (n = Infinity) => {
      if (ownN <= n) safely(() => storage.removeItem(own), undefined);
    },
    drop: (keys) => keys.forEach((k) => safely(() => storage.removeItem(k), undefined)),
  };
}

/** The web lock an open page holds (session.ts), so others can tell it is still open. */
const PAGE_LOCK = 'note-board:page:';

type Locks = Pick<LockManager, 'request' | 'query'>;
const locksHere = (): Locks | undefined => (typeof navigator === 'undefined' ? undefined : navigator.locks);

/** Held until this page closes, however it closes. */
export function markOpen(client: string, locks = locksHere()) {
  locks?.request(PAGE_LOCK + client, () => new Promise(() => {})).catch(() => {});
}

/** Every page of the app open in this browser. None where the browser can't tell: a page's unsent changes may then be sent twice, which changes nothing unless they were edited again in between. */
export async function openPages(locks = locksHere()): Promise<Set<string>> {
  try {
    const { held = [] } = (await locks?.query()) ?? {};
    return new Set(held.flatMap(({ name }) => (name?.startsWith(PAGE_LOCK) ? [name.slice(PAGE_LOCK.length)] : [])));
  } catch {
    return new Set();
  }
}
