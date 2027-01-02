import { useEffect, useRef } from 'react';
import { appStore, useAppState } from '../store/appStore';
import { useEscapeLayer } from './escapeLayer';
import { CloseIcon } from './icons';
import { useCoverBoard } from './textField';

type Row = [string, string];

/** Every keyboard shortcut, grouped. ⌘ works in place of Ctrl on a Mac. */
const GROUPS: { title: string; keys: Row[] }[] = [
  {
    title: 'Board',
    keys: [
      ['Ctrl+Z / Ctrl+Y', 'Undo / redo (also while typing)'],
      ['Left button on empty board', 'Hold and move to drag the board around'],
      ['Double-click empty board', 'Add a note card right under the cursor (desktop mouse)'],
      ['Middle button, or left + right buttons together', 'Hold and move to draw a selection box, wherever the pointer is on the board; add Ctrl or Shift to keep what is already selected (Ctrl or Shift with the left button on empty board does the same)'],
      ['Ctrl+= / Ctrl+− / Ctrl+0', 'Zoom in / out / back to 100% (in the Checklist panel: its text bigger / smaller / back to Normal)'],
      ['Shift+1', 'Fit to screen: every card and container in view'],
      ['Ctrl+arrows', 'Switch boards: Left / Right the previous / next board in the Boards menu, Up the board above, Down the first board inside (not while typing)'],
      ['Ctrl+1 … Ctrl+9', 'Open the first to ninth board in the Boards menu (also while typing)'],
      ['Ctrl+scroll or pinch', 'Zoom at the pointer'],
      ['?', 'Show or hide this list'],
    ],
  },
  {
    title: 'Cards and containers',
    keys: [
      ['Ctrl+A', 'Select every card and container (in a checklist: see below)'],
      ['Ctrl+C', 'Copy the selection'],
      ['Ctrl+V', 'Paste the selection'],
      ['Ctrl+V with a web address copied', 'Add it as a link card (a picture or video address shows it); you can also drag an address in from another tab'],
      ['Ctrl+V with plain text copied', 'Add it as a note card (multi-line text also offers a “Split into N cards” button)'],
      ['Ctrl+D', 'Duplicate the selection'],
      ['Delete', 'Delete the selection (Backspace too)'],
      ['Arrows (Shift: 5 steps)', 'Move the selection'],
      ['Arrows with nothing selected', 'Pan the board (Shift: farther); not on a phone'],
      ['Alt+arrows', 'Jump to the nearest card or container that way'],
      ['Escape', 'Leave a text field (keeps the card selected), then clear the selection'],
    ],
  },
  {
    title: 'Text',
    keys: [
      ['Ctrl+B / Ctrl+I / Ctrl+U', 'Bold / italic / underline: the whole text box, selected items, or every box in selected cards'],
      ['Ctrl+Shift+. / Ctrl+Shift+,', 'Larger / smaller, one size at a time (10 to 36), as in Google Docs'],
      ['Highlight some text', 'Shows the format bar: bold, italic, underline, size and font'],
      ['Alt+F10', 'With text highlighted: move into the format bar (arrows or Tab to move around it, Enter to press, Escape to go back to the text)'],
    ],
  },
  {
    title: 'Checklists',
    keys: [
      ['Enter', 'Split at the cursor; at the start, add an item above'],
      ['Ctrl+Enter', 'Tick the item (or untick it); the cursor stays in it'],
      ['Ctrl+Shift+Enter', 'Tick the item and everything in its group (its top-level item and every sub-item); again to untick them all'],
      ['Ctrl+Alt+Enter (or Alt+click box)', 'Mark an item “Won’t do” (skipped, excluded from progress counts); again to reopen'],
      ['Ctrl+. (or click the item’s dots)', 'The item’s menu: sort its list, or copy it to the Main checklist'],
      ['Alt+Enter', 'Open or jump to a quiet note directly beneath this checklist item (Escape returns to the item)'],
      ['Tab / Shift+Tab', 'Nest under the item above / move out a level'],
      ['Backspace in an empty item', 'Delete it'],
      ['Delete at the end', 'Join the next item into this one'],
      ['Delete in a ticked item', 'Delete it, like its trash can'],
      ['Up / Down', 'Move between items and cards'],
      ['Ctrl+Shift+Up / Down', 'Move the item up / down past its neighbor'],
      ['Ctrl+Up / Down', 'Hide / show the sub-items of the item being typed in'],
      ['Shift+click, or press and drag', 'Select several items (drag on into the next cards of a container)'],
      ['Ctrl+A again and again', "Select the item text, the parent item with its sub-items, the list, the container's lists, then the whole board"],
      ['Ctrl+Enter with items selected', 'Complete them all; again to untick them'],
      ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy / cut / paste selected items'],
      ['Ctrl+Shift+C', 'Clean up: move every ticked item into Completed (also while typing; with the Checklist panel in use, that list only)'],
      ['Ctrl+Shift+Backspace', 'Delete every ticked item on this board (asks first; Control on a Mac too)'],
    ],
  },
  {
    title: 'Journal',
    keys: [
      ['Ctrl+B / Ctrl+I / Ctrl+U', 'Bold / italic / underline the selected words (or what you type next)'],
      ['Ctrl+Shift+X', 'Strikethrough'],
      ['Ctrl+Shift+H', 'Highlight yellow; again to take it off'],
      ['Ctrl+Shift+8 / Ctrl+Shift+7', 'Bulleted / numbered list'],
      ['Ctrl+Shift+. / Ctrl+Shift+,', 'Larger / smaller text: the next size up or down in the Aa menu, as in Google Docs'],
      ['Alt+I, then R', 'Divider line, as the Divider button does (Option on a Mac), as in Google Docs'],
      ['-- then Enter', 'On an empty line, turn it into a divider line'],
      ['Enter', 'Next list item; on an empty item, end the list'],
      ['Tab / Shift+Tab in a list', 'Indent / outdent the item'],
    ],
  },
  {
    title: 'Google Calendar',
    keys: [
      ['Delete / Backspace', 'Delete the event whose card is open (a series asks which, press again for all; read-only events can’t be deleted)'],
      ['Escape', 'Close the event’s card, then the panel'],
      ['Ctrl+Z / Ctrl+Y', 'Undo / redo this session’s event changes, while the panel is open (the newer of those and the board’s changes goes first)'],
      ['N', 'New event on the day looked at, 12 to 1pm'],
      ['T', 'Go to today'],
      ['/', 'Search the calendar (Ctrl+F is still the board’s Find)'],
      ['← / →', 'The week or month before / after'],
      ['E or Enter', 'Edit the event whose card is open'],
      ['Ctrl+D', 'Copy the event whose card is open, at the same time (without its guests)'],
    ],
  },
];

/** The website pages beside the app (SPEC "Website"), opened in a new tab so the board stays open. */
const SITE_LINKS = [
  ['About BusyAnts', 'about'],
  ['FAQ', 'faq'],
  ['Terms of use', 'terms'],
  ['Privacy policy', 'privacy'],
];

/**
 * The keyboard shortcuts panel: opened by its row in the toolbar's ⋯ or the ? key; Escape, the ? key or its × closes it.
 * It covers the board like Send feedback does (U9): no board key acts behind it, focus moves into it and Tab stays in it,
 * and closing puts focus back where it was.
 */
export function ShortcutsPanel() {
  return useAppState((s) => s.ui.shortcutsOpen) ? <Panel /> : null;
}

function Panel() {
  const backdrop = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  useCoverBoard(backdrop);
  useEffect(() => panel.current?.focus({ preventScroll: true }), []);
  // Escape or ? closes it (the board's keys are off while it covers the board, so it listens itself).
  useEscapeLayer(
    true,
    () => {
      appStore.closeShortcuts();
      return true;
    },
    'modal',
  );
  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (!(e.key === '?' && !e.ctrlKey && !e.metaKey)) return;
      e.preventDefault();
      appStore.closeShortcuts();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, []);
  return (
    <div ref={backdrop} className="shortcuts-backdrop" onPointerDown={(e) => e.target === e.currentTarget && appStore.closeShortcuts()}>
      <section ref={panel} className="shortcuts-panel" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" tabIndex={-1}>
        <header className="shortcuts-header">
          <h2>Keyboard shortcuts</h2>
          <button type="button" className="icon-button" aria-label="Close" title="Close (Escape)" onClick={appStore.closeShortcuts}>
            <CloseIcon />
          </button>
        </header>
        {GROUPS.map((g) => (
          <div key={g.title} className="shortcuts-group">
            <h3>{g.title}</h3>
            <dl>
              {g.keys.map(([key, what]) => (
                <div key={key} className="shortcut">
                  <dt>
                    <kbd>{key}</kbd>
                  </dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
        <nav className="shortcuts-site" aria-label="About BusyAnts">
          {SITE_LINKS.map(([name, page]) => (
            <a key={page} href={`${import.meta.env.BASE_URL}${page}/`} target="_blank" rel="noopener noreferrer">
              {name}
            </a>
          ))}
        </nav>
      </section>
    </div>
  );
}
