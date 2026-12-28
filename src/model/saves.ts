// Which saves of a person's own boards the version online holds (launch review, 2026-12-23), kept in
// the `client` text saved with them. Used by the app and by the Claude connector (mcp/).

/** The latest save of each page known to be in a version online: page id → number, which only goes up. */
export type Saves = Record<string, number>;

/** How many pages' latest saves are remembered with the boards. */
const SAVES_KEPT = 40;

/**
 * The `client` field of a person's boards: the page that saved them and the number of that save, then
 * the latest save of the pages before it ("page:12 other:7"), so a page can tell whether a save of
 * its own got in. A field of its own would need new rules. A plain name (the app from before this,
 * a deleting marker) is read as just that page.
 */
export function readClient(text: string): { client: string; saves?: Saves } {
  if (!/^\S+:\d+( \S+:\d+)*$/.test(text)) return { client: text };
  const saves: Saves = {};
  const pages = text.split(' ').map((t) => t.split(/:(?=\d+$)/));
  for (const [page, n] of pages) saves[page] ??= Number(n);
  return { client: pages[0][0], saves };
}

export function clientText(client: string, save: number, before: Saves = {}): string {
  const others = Object.entries(before).filter(([page]) => page !== client);
  return [[client, save], ...others].slice(0, SAVES_KEPT).map(([page, n]) => `${page}:${n}`).join(' ');
}
