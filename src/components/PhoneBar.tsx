import { useEffect, useRef, useState } from 'react';
import { useEscapeLayer, useOutsidePointerDown } from './escapeLayer';
import { ShareButton } from './SharePanel';
import { appStore, useAppState, useViewOnly } from '../store/appStore';
import { CoffeeIcon, InfoIcon, ListViewIcon, MoreIcon, PlusIcon, RedoIcon, SearchIcon, SignOutIcon, UndoIcon } from './icons';
import {
  AiSettingsButton,
  BrainDumpButton,
  CleanUpButton,
  CollapseAllButton,
  ColourControl,
  AppearanceMenu,
  FeedbackButton,
  FileMenu,
  LineUpButton,
  MoveToBoardButton,
  SameWidthButton,
  SnapButton,
  TidyButton,
} from './Toolbar';
import { TextSizeButtons } from './ZoomControl';
import { LockButton } from './Lock';
import { DONATE_URL } from '../model/constants';
import { panToListEnd } from '../model/listOrder';
import { canvasRect } from './canvasDom';
import { keepsBlockCursor } from './textField';
import { CompletedButton } from './CompletedPanel';
import { VisualizerButton } from './VisualizerButton';
import { HistoryButton } from './HistoryPanel';
import { PomodoroButton } from './PomodoroPanel';
import { HabitsButton } from './HabitsPanel';
import { listView } from '../store/listView';
import { useListOn, useListView } from './useListView';

/**
 * Phone layout (owner request): a bar along the bottom, in reach of a thumb, with Undo, Redo,
 * + (add a card or container), the list view (owner request 2027-01-02) and ⋯ (every other toolbar button).
 * Tapping outside an open menu closes it.
 */
export function PhoneBar({ onSignOut }: { onSignOut?: () => void }) {
  const canUndo = useAppState((s) => s.ui.canUndo);
  const canRedo = useAppState((s) => s.ui.canRedo);
  // A read-only board (job 161): no Undo, Redo, Add or arranging; text size stays.
  const viewOnly = useViewOnly();
  const [open, setOpen] = useState<'add' | 'more' | null>(null);
  const listOn = useListOn();
  const listed = useListView();
  const root = useRef<HTMLDivElement>(null);
  // A panel opened from the top bar's buttons (also with the keyboard, which is no tap outside) closes the menus.
  const panel = useAppState((s) => s.ui.sidePanel ?? (s.ui.checklistOpen ? 'checklist' : null));
  useEffect(() => {
    if (panel) setOpen(null);
  }, [panel]);

  useOutsidePointerDown(open !== null, root, () => setOpen(null), (t) => Boolean(t?.closest('dialog.ask')));
  useEscapeLayer(open !== null, () => {
    setOpen(null);
    return true;
  });

  const toggle = (menu: 'add' | 'more') => setOpen((o) => (o === menu ? null : menu));
  const add = (kind: 'note' | 'todo' | 'column' | 'board') => {
    setOpen(null);
    const end = listed && canvasRect();
    if (end) {
      const { board, ui, view } = appStore.getState();
      const pan = panToListEnd(board, kind, ui.selection.length === 1 ? ui.selection[0] : null, appStore.measuredHeight, view, end);
      if (pan) appStore.panBy(pan.dx, pan.dy);
    }
    if (kind === 'column') appStore.addColumn();
    else if (kind === 'board') appStore.addBoardCard();
    else appStore.addCard(kind, !listed); // as wide as the screen at the board's zoom, which the list doesn't show
  };

  return (
    <div ref={root} className="phone-bar-wrap">
      {open === 'add' && !viewOnly && (
        <div className="phone-sheet phone-add" role="menu" aria-label="Add">
          <button type="button" role="menuitem" onClick={() => add('note')}>
            Note
          </button>
          <button type="button" role="menuitem" onClick={() => add('todo')}>
            Checklist
          </button>
          <button type="button" role="menuitem" onClick={() => add('column')}>
            Container
          </button>
          <button type="button" role="menuitem" onClick={() => add('board')}>
            Sub-board
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(null);
              appStore.openBrainDump();
            }}
          >
            Brain dump
          </button>
        </div>
      )}
      {open === 'more' && (
        <div className="phone-sheet phone-more" role="dialog" aria-label="More">
          <span className="phone-grab" aria-hidden />
          <div className="phone-tiles">
            <button
              type="button"
              className="tb-button"
              onClick={() => {
                setOpen(null);
                appStore.openFind();
              }}
            >
              <SearchIcon />
              Search
            </button>
            <ShareButton phone />
            <HistoryButton label="History" onOpen={() => setOpen(null)} />
            <CompletedButton onOpen={() => setOpen(null)} />
            <PomodoroButton labelled onOpen={() => setOpen(null)} />
            <HabitsButton labelled onOpen={() => setOpen(null)} />
            <FeedbackButton tile onOpen={() => setOpen(null)} />
          </div>
          <section className="phone-arrange" aria-labelledby="phone-arrange">
            <h2 id="phone-arrange" className="phone-label">
              Board
            </h2>
            <div className="phone-row">
              <TextSizeButtons />
            </div>
            {!viewOnly && (
              <>
                <div className="phone-rows">
                  <BrainDumpButton labelled onOpen={() => setOpen(null)} />
                  <SnapButton />
                  <ColourControl />
                  <TidyButton labelled onOpen={() => setOpen(null)} />
                  <MoveToBoardButton onOpen={() => setOpen(null)} />
                  <LockButton />
                </div>
                <div className="phone-four">
                  <CollapseAllButton labelled />
                  <SameWidthButton labelled />
                  <LineUpButton />
                  <CleanUpButton />
                </div>
              </>
            )}
          </section>
          <section className="phone-rest" aria-labelledby="phone-rest">
            <h2 id="phone-rest" className="phone-label">
              More
            </h2>
            <div className="phone-rows">
              <FileMenu />
              <AppearanceMenu />
              <AiSettingsButton onOpen={() => setOpen(null)} />
              <VisualizerButton onOpen={() => setOpen(null)} />
              <a className="tb-button" href={`${import.meta.env.BASE_URL}about/`} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(null)}>
                <InfoIcon />
                About BusyAnts
              </a>
              <a className="tb-button" href={DONATE_URL} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(null)}>
                <CoffeeIcon />
                Buy me a coffee
              </a>
              {onSignOut && (
                <button type="button" className="tb-button" onClick={onSignOut}>
                  <SignOutIcon />
                  Sign out
                </button>
              )}
            </div>
          </section>
        </div>
      )}
      <nav className="phone-bar" role="toolbar" aria-label="Board actions">
        {!viewOnly && (
          <>
            <button type="button" aria-label="Undo" aria-disabled={canUndo ? undefined : true} onClick={appStore.undo} {...keepsBlockCursor}>
              <UndoIcon />
            </button>
            <button type="button" aria-label="Redo" aria-disabled={canRedo ? undefined : true} onClick={appStore.redo} {...keepsBlockCursor}>
              <RedoIcon />
            </button>
            <button type="button" className="phone-add-button" aria-label="Add" aria-haspopup="menu" aria-expanded={open === 'add'} onClick={() => toggle('add')}>
              <PlusIcon size={22} />
            </button>
          </>
        )}
        <button
          type="button"
          aria-label="List view"
          aria-pressed={listOn}
          onClick={() => {
            setOpen(null);
            listView.toggle();
          }}
        >
          <ListViewIcon />
          <span aria-hidden="true">List</span>
        </button>
        <button type="button" aria-label="More" aria-haspopup="dialog" aria-expanded={open === 'more'} onClick={() => toggle('more')}>
          <MoreIcon />
        </button>
      </nav>
    </div>
  );
}
