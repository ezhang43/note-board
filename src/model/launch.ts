import { webAddress } from './media';

// How the app was opened from a phone (job android-share): a shortcut on the app's icon, or something shared to it
// from another app. Both are addresses listed in public/manifest.webmanifest (`shortcuts` and `share_target`).

const PANELS = ['brain-dump', 'checklist', 'journal'] as const;

/** What another app shared. Any part may be empty, or in the wrong place: Android leaves `url` empty and puts an address in `text`. */
export interface Shared {
  title: string;
  text: string;
  url: string;
}

export type Launch = { open: (typeof PANELS)[number] } | { share: Shared };

/** The card something shared makes: a link card for a web address, else a note. */
export type SharedCard = { url: string; title: string } | { text: string };

/** What the page's address (its ?… part) asks the app to do as it opens, if anything. */
export function launchFrom(search: string): Launch | null {
  const params = new URLSearchParams(search);
  const open = PANELS.find((p) => p === params.get('open'));
  if (open) return { open };
  const part = (name: string) => (params.get(name) ?? '').replace(/\r\n?/g, '\n').trim();
  const share = { title: part('share-title'), text: part('share-text'), url: part('share-url') };
  return share.title || share.text || share.url ? { share } : null;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** A web address, alone or with a page's title, makes a link card; anything else one note of its parts, leaving out a part another one already says. */
export function sharedCard({ title, text, url }: Shared): SharedCard {
  const all = [title, text, url].map((p) => p.replace(/\r\n?/g, '\n').trim()).filter(Boolean);
  const parts = all.filter((p, i) => !all.some((q, j) => (q === p ? j < i : q.includes(p))));
  const address = parts.find((p) => webAddress(p));
  const rest = parts.filter((p) => p !== address);
  if (address && (!rest.length || (rest.length === 1 && rest[0] === title.trim()))) return { url: address, title: oneLine(rest[0] ?? '') };
  return { text: parts.join('\n') };
}

const PREVIEW_MAX = 200;

/** What the card will say, on one line, cut short when it is long: shown before it is added. */
export function sharedPreview(card: SharedCard): string {
  const chars = Array.from(oneLine('text' in card ? card.text : `${card.title} ${card.url}`));
  return chars.length > PREVIEW_MAX ? `${chars.slice(0, PREVIEW_MAX - 1).join('')}…` : chars.join('');
}
