// Small inline icons used by the toolbar and zoom control.
// The hover-only buttons on checklist rows and card headers draw theirs with CSS instead (styles.css, .ci-trash and the
// others, job perf-fewer-elements). simple: the trash can, arrows, clock and collapse arrow there are hand copies of the
// drawings here; change both together (a build step could generate them if the icons start changing often).

const common = {
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

export function UndoIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" strokeWidth="1.6" {...common}>
      <path d="M5.5 3L2.5 6l3 3" />
      <path d="M2.5 6h7a4 4 0 0 1 0 8H7" />
    </svg>
  );
}

export function RedoIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" strokeWidth="1.6" {...common}>
      <path d="M10.5 3l3 3-3 3" />
      <path d="M13.5 6h-7a4 4 0 0 0 0 8H9" />
    </svg>
  );
}

export function GridIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" {...common}>
      <path d="M1.5 5.5h13M1.5 10.5h13M5.5 1.5v13M10.5 1.5v13" />
    </svg>
  );
}

export function CaretIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" strokeWidth="1.8" {...common} style={{ stroke: 'var(--ink-faint)' }}>
      <path d="M3 4.5l3 3 3-3" />
    </svg>
  );
}

export function PlusIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" strokeWidth="1.8" {...common}>
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

/** Appearance menu: a circle, half filled (light and dark, and a color to pick). */
export function AppearanceIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 0 0 17z" fill="currentColor" />
    </svg>
  );
}

/** Dark mode toggle: a moon. */
export function MoonIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
    </svg>
  );
}

/** Keyboard shortcuts: a keyboard. */
export function KeyboardIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
      <path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14h8" />
    </svg>
  );
}

/** Sign out: an arrow leaving through a door. */
export function SignOutIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M15 8l4 4-4 4M19 12H9" />
    </svg>
  );
}

/** Collapse all (arrows pointing in) or expand all (arrows pointing out). */
export function CollapseAllIcon({ expand }: { expand: boolean }) {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      {expand ? <path d="M7 9l5-5 5 5M7 15l5 5 5-5" /> : <path d="M7 4l5 5 5-5M7 20l5-5 5 5" />}
    </svg>
  );
}

/** Same width: two bars of equal length between two upright lines. */
export function SameWidthIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M4 4v16M20 4v16" />
      <rect x="7" y="6" width="10" height="4" rx="1" />
      <rect x="7" y="14" width="10" height="4" rx="1" />
    </svg>
  );
}

/** Line up: three bars of different lengths hanging level from one line. */
export function LineUpIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M3 4h18" />
      <rect x="4" y="8" width="4" height="12" rx="1" />
      <rect x="10" y="8" width="4" height="7" rx="1" />
      <rect x="16" y="8" width="4" height="10" rx="1" />
    </svg>
  );
}

/** A padlock; `open`: its shackle is up. */
export function LockIcon({ open = false }: { open?: boolean }) {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d={open ? 'M8 11V7a4 4 0 0 1 7.5-2' : 'M8 11V7a4 4 0 0 1 8 0v4'} />
    </svg>
  );
}

/** Move to board: an arrow from one board over to another. */
export function MoveToBoardIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <rect x="3" y="12" width="7" height="8" rx="1.5" />
      <rect x="14" y="12" width="7" height="8" rx="1.5" />
      <path d="M6.5 8c1.5-4 9.5-4 11 0M18.5 4l-1 4-4-1" />
    </svg>
  );
}

/** `color`: the arrow's stroke; `currentColor` lets the button's CSS (its hover) set it. */
export function ChevronIcon({ collapsed, color = 'var(--ink-faint)' }: { collapsed: boolean; color?: string }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      strokeWidth="1.8"
      {...common}
      className="collapse-arrow"
      style={{ stroke: color, transform: collapsed ? 'rotate(-90deg)' : 'none' }}
    >
      <path d="M3 4.5l3 3 3-3" />
    </svg>
  );
}

export function CloseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 14 14" strokeWidth="1.8" {...common} style={{ stroke: 'var(--placeholder)' }}>
      <path d="M3 3l8 8M11 3l-8 8" />
    </svg>
  );
}

/** A stopwatch: the focus timer. */
export function TimerIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <circle cx="12" cy="13.5" r="7.5" />
      <path d="M12 9.5v4l2.5 2M10 3h4M12 3v3" />
    </svg>
  );
}

export function ExternalIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" strokeWidth="1.8" {...common}>
      <path d="M9 3h4v4M13 3L7 9M11 10v3H3V5h3" />
    </svg>
  );
}

export function TrashIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" {...common}>
      <path d="M2.5 4h11M6.5 4V2.5h3V4M4 4l.7 9.2a1 1 0 0 0 1 .8h4.6a1 1 0 0 0 1-.8L12 4M6.8 6.8v4.4M9.2 6.8v4.4" />
    </svg>
  );
}

/** A pencil: change this (a calendar event's card). */
export function PencilIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" {...common}>
      <path d="M10.5 2.5l3 3L5.5 13.5 2 14l.5-3.5 8-8zM9 4l3 3" />
    </svg>
  );
}

export function MinusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.8" {...common}>
      <path d="M3 8h10" />
    </svg>
  );
}

/** Phone bar: more board actions. */
/** The phone's list view: cards one under another. */
export function ListViewIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" strokeWidth="1.9" {...common}>
      <rect x="4" y="4" width="16" height="6.5" rx="2" />
      <rect x="4" y="13.5" width="16" height="6.5" rx="2" />
    </svg>
  );
}

export function MoreIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" strokeWidth="2.4" {...common}>
      <path d="M5 12h.01M12 12h.01M19 12h.01" />
    </svg>
  );
}

/**
 * Phone item bar: indent or outdent, as in a text editor: a full-width line above and below, the
 * lines between pushed in, and a solid arrowhead pointing the way the item moves.
 */
export function IndentIcon({ out = false }: { out?: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M3 5h18M3 19h18M12 10h9M12 14h9" />
      <path d={out ? 'M8 9.5v5L3.5 12z' : 'M3.5 9.5v5L8 12z'} fill="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

/** Phone item bar: move up (or down). */
export function ArrowIcon({ down = false }: { down?: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      {down ? <path d="M12 5v14M6 13l6 6 6-6" /> : <path d="M12 19V5M6 11l6-6 6 6" />}
    </svg>
  );
}

/** Phone item bar: tick. */
export function CheckIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" strokeWidth="2" {...common}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/** Clean up, in the menus; a list's own Clean up draws the same broom in CSS (.ci-broom, cards.css). */
export function BroomIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M20.5 3.5l-7 7M10.6 8.4l5 5c-.6 3.6-2.6 6-6.1 7.1l-6-6c1.1-3.5 3.5-5.5 7.1-6.1zM8.2 19.2l2.1-3M4.8 15.8l3-2.1" />
    </svg>
  );
}

/** Completed panel: a ticked box. */
export function CompletedIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M8.5 12.5l2.5 2.5 4.5-5" />
    </svg>
  );
}

/** Visualizer: the tilted ring with a spark rising from its middle. */
export function VisualizerIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <ellipse cx="12" cy="16" rx="8.5" ry="4" />
      <path d="M12 16V6" />
      <path d="M12 3v1.5M9.2 5.3l.9.9M14.8 5.3l-.9.9" />
    </svg>
  );
}

/** Version history: a clock with an arrow going back round it. */
export function HistoryIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

/** Fit to screen: four corners pointing out. */
export function FitIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M4 9V4h5" />
      <path d="M20 9V4h-5" />
      <path d="M4 15v5h5" />
      <path d="M20 15v5h-5" />
    </svg>
  );
}

/** Search: a magnifying glass. */
export function SearchIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.9" {...common}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </svg>
  );
}

/** Boards: two stacked boards (owner request: several boards). */
export function BoardsIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" strokeWidth="1.5" {...common}>
      <rect x="1.5" y="4.5" width="10" height="9" rx="1.5" />
      <path d="M4.5 2.5h8.5a1.5 1.5 0 0 1 1.5 1.5v7" />
    </svg>
  );
}

/** Google Calendar panel: a calendar page with a grid of days. */
export function CalendarDaysIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 9.5h17M8 3v4M16 3v4M8 13.5h.01M12 13.5h.01M16 13.5h.01M8 17h.01M12 17h.01" />
    </svg>
  );
}

/** Buy me a coffee: a cup with a handle and steam. */
export function CoffeeIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M4 10h13v4a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6v-4z" />
      <path d="M17 11h1.5a2.5 2.5 0 0 1 0 5H17" />
      <path d="M8 3v3M12 3v3" />
    </svg>
  );
}

/** Share: two people (owner request: editing together). */
export function ShareIcon({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" strokeWidth="1.7" {...common}>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M16.2 14.1c2.4-.3 4.1 1.2 4.6 4" />
    </svg>
  );
}

/** A chain link: the Share panel's "Anyone with this link". */
export function LinkIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" strokeWidth="1.7" {...common}>
      <path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1" />
      <path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1" />
    </svg>
  );
}

/** An eye: the View only badge (job 161). */
export function EyeIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </svg>
  );
}

/** A speech bubble: the Can comment badge (job 161). */
export function CommentIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M4.5 5.5h15a1 1 0 011 1v9a1 1 0 01-1 1H10l-4.5 3.5v-3.5h-1a1 1 0 01-1-1v-9a1 1 0 011-1z" />
    </svg>
  );
}

/** The toolbar's Add buttons and menus (Honey Workshop look, 2026-10-16). */
export function NoteIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M15 21H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v11z" />
      <path d="M15 21v-5a1 1 0 0 1 1-1h4" />
    </svg>
  );
}

/** Brain dump: a few lines of text with a spark, lines becoming cards. */
export function BrainDumpIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M4 6h8M4 12h5M4 18h8" />
      <path d="M17 4v6M14 7h6M17 14v6M14 17h6" />
    </svg>
  );
}

export function ChecklistIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M3 6.5l1.5 1.5L7.5 5M3 15.5L4.5 17l3-3M11 7h10M11 16h10" />
    </svg>
  );
}

export function ContainerIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18" />
    </svg>
  );
}

export function InfoIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

export function ArrangeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  );
}

export function FileIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" />
      <path d="M14 3v5h5" />
    </svg>
  );
}

/** Journal: a closed book with a title line and a page edge. */
export function JournalIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M6 3.5h11.5a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H6a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2z" />
      <path d="M4 17.5a2 2 0 0 1 2-2h12.5M9 8h6" />
    </svg>
  );
}

/** Habits: a row of three day boxes, the first two ticked. */
export function HabitsIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <rect x="2.5" y="8" width="5.5" height="8" rx="1.5" />
      <rect x="9.25" y="8" width="5.5" height="8" rx="1.5" />
      <rect x="16" y="8" width="5.5" height="8" rx="1.5" />
      <path d="M4 12l1 1.2 1.6-2.4M10.75 12l1 1.2 1.6-2.4" />
    </svg>
  );
}

export function FeedbackIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4V6a1 1 0 0 1 1-1z" />
    </svg>
  );
}

/** A key: AI settings (the person's own Anthropic key). */
export function KeyIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <circle cx="8" cy="15" r="4" />
      <path d="M11 12l9-9M16 7l3 3M14 9l2 2" />
    </svg>
  );
}

/** The main checklist (owner request, 2026-11-12): a clipboard with two ticked lines (Add Checklist's icon is the bare lines). */
export function ClipboardCheckIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <path d="M9 4H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2" />
      <rect x="9" y="2.5" width="6" height="3" rx="1" />
      <path d="M8.5 11l1.2 1.2 2.1-2.4M8.5 16l1.2 1.2 2.1-2.4M14 11h2M14 16h2" />
    </svg>
  );
}

/** Tidy with AI: a four-point spark with a small companion spark. */
export function TidyIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 16 16" strokeWidth="1.5" {...common}>
      <path d="M7.5 2L8.9 6.1L13 7.5L8.9 8.9L7.5 13L6.1 8.9L2 7.5L6.1 6.1Z" />
      <path d="M12.5 2v2.4M11.3 3.2h2.4" />
    </svg>
  );
}

/** Expand or collapse the Calendar panel in Month view (arrows pointing out to widen, in to restore). */
export function ExpandPanelIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.7" {...common}>
      {expanded ? (
        <>
          <path d="M6.5 6.5L2.5 2.5M6.5 3.5v3h-3" />
          <path d="M9.5 9.5l4 4M9.5 12.5v-3h3" />
        </>
      ) : (
        <>
          <path d="M2.5 6.5v-4h4M2.5 2.5l4 4" />
          <path d="M13.5 9.5v4h-4M13.5 13.5l-4-4" />
        </>
      )}
    </svg>
  );
}

/** QR code icon for sharing links in SharePanel. */
export function QrIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" strokeWidth="1.8" {...common}>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M14 14h3v3h-3zM20 14h1M14 20h3M20 18v3h-1" />
    </svg>
  );
}

