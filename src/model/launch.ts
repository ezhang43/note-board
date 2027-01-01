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

/** Whether `text` already says `title`: it starts with it (not as the beginning of a longer word), or has it as a line of its own. */
const says = (text: string, title: string) => text.split('\n').some((line) => line.trim() === title) || (text.startsWith(title) && !/^[\p{L}\p{N}]/u.test(text.slice(title.length)));

/** Whether `text` already holds the address `url`, apart from punctuation around it: not as the beginning of a longer address. */
const holds = (text: string, url: string) => text.split(/\s+/).some((word) => word.includes(url) && !/[\p{L}\p{N}]/u.test(word.replace(url, () => '')));

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** A web address, alone or with a page's title, makes a link card; anything else one note of its parts, leaving out a part another one already says. */
export function sharedCard(shared: Shared): SharedCard {
  const [title, text, url] = [shared.title, shared.text, shared.url].map((p) => p.replace(/\r\n?/g, '\n').trim());
  // All there is besides the title: the text and the address, once when the text already holds the address.
  const body = [text, holds(text, url) ? '' : url].filter(Boolean).join('\n');
  const address = webAddress(body) ?? (body ? null : webAddress(title));
  if (address) return { url: address, title: title === address ? '' : oneLine(title) };
  return { text: title && !says(body, title) ? [title, body].filter(Boolean).join('\n') : body };
}

/** Who else will see a card put on board `id`, as the question says it: '' for a board only this person sees. */
export function seenBy(id: string, shares: { boards: string[] }[], published: Record<string, string>): string {
  if (Object.hasOwn(published, id)) return 'This board has a public page, so anyone with its link will see it.';
  return shares.some((s) => s.boards.includes(id)) ? 'Everyone this board is shared with will see it.' : '';
}

const PREVIEW_MAX = 200;

/** What the card will say, on one line, cut short when it is long: shown before it is added. */
export function sharedPreview(card: SharedCard): string {
  const chars = Array.from(oneLine('text' in card ? card.text : `${card.title} ${card.url}`));
  return chars.length > PREVIEW_MAX ? `${chars.slice(0, PREVIEW_MAX - 1).join('')}…` : chars.join('');
}
