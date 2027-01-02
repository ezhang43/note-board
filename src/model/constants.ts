/** Size of one grid step on the board, in board pixels. */
export const GRID = 20;

/** Zoom limits (30%–250%) and the step used by the zoom buttons and Ctrl+= / Ctrl+−. */
export const MIN_ZOOM = 0.3;
export const MAX_ZOOM = 2.5;
export const ZOOM_STEP = 1.2;

/** Find zooms a board that is smaller than this in to exactly this, so the text can be read (owner request 2026-10-19). */
export const FIND_MIN_ZOOM = 0.6;

/** How strongly Ctrl+scroll and trackpad pinch zoom. */
export const WHEEL_ZOOM_SPEED = 0.0025;

/** How far scroll / trackpad swipe pans the board, as a share of the scroll distance (owner request: half). */
export const WHEEL_PAN_SPEED = 0.5;

export const DEFAULT_BOARD_NAME = 'My first board';

/** Block sizes, in board pixels. */
export const CARD_W = 240;
export const COLUMN_W = 280;
/** Minimum height of an open column. */
export const COLUMN_MIN_H = 220;

/**
 * The size new blocks start at (owner request 2027-01-02: 240 and 280 were too small to use). Saved on the
 * block when it is made, so blocks from before keep their size (an unsized card is still CARD_W).
 */
export const NEW_CARD_W = 340;
export const NEW_LIST_H = 160;
export const NEW_COLUMN_W = 360;
export const NEW_COLUMN_H = 260;

/** Resizing limits. */
export const CARD_MIN_W = 200;
export const CARD_MAX_W = 1280;
export const COLUMN_MIN_W = 240;
export const COLUMN_MAX_W = 1280;
export const BLOCK_MIN_H = 100;
/** A collapsed card can be resized down to just its header. */
export const COLLAPSED_MIN_H = 40;
export const BLOCK_MAX_H = 700;

/** While resizing, a width or height this close to another block's snaps to match it. */
export const SIZE_MATCH_TOLERANCE = 8;

/** Loose blocks keep at least this much space between them. */
export const BLOCK_GAP = 10;

/** A press only becomes a drag after the pointer moves this far (screen pixels). */
export const DRAG_THRESHOLD = 5;

/** While dragging a card, a column counts as "under" the pointer up to this far below its bottom edge. */
export const COLUMN_DROP_REACH = 60;

/**
 * Heights to assume for a brand-new block before it has been drawn and measured,
 * so it can be placed where it won't cover anything.
 */
export const NEW_BLOCK_H = { note: 160, todo: NEW_LIST_H, link: 160, completed: 160, board: 120, column: NEW_COLUMN_H } as const;

/** The owner's Buy Me a Coffee page (owner request 2026-10-05), opened by the coffee button. */
export const DONATE_URL = 'https://buymeacoffee.com/ezcookie';

/** Phone: space kept at each side of the screen by a list that fills its width, in screen pixels. */
export const PHONE_MARGIN = 16;
