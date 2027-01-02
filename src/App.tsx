import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react';
import './appFonts';
import { Canvas } from './components/Canvas';
import { CardFocusModal } from './components/CardFocusModal';
import { CommentThread } from './components/Comments';
import { EstimatePicker } from './components/Estimate';
import { ask, ConfirmDialog } from './components/ConfirmDialog';
import { UndoToast } from './components/UndoToast';
import { DeleteCompleted } from './components/DeleteCompleted';
import { DeleteAccountPanel } from './components/DeleteAccountPanel';
import { AiSettingsDialog } from './components/AiSettings';
import { AiTidyDialog } from './components/AiTidyDialog';
import { BrainDumpDialog } from './components/BrainDumpDialog';
import { MoveDialog } from './components/MoveDialog';
import { FeedbackPanel } from './components/FeedbackPanel';
import { FindBar } from './components/FindBar';
import { FolderBackupPanel } from './components/FolderBackupPanel';
import { FormatBar } from './components/FormatBar';
import { HistoryPanel, PreviewBar } from './components/HistoryPanel';
import { ItemBar } from './components/ItemBar';
import { ItemMenu } from './components/ItemMenu';
import { LiveRegion } from './components/LiveRegion';
import { PhoneBar } from './components/PhoneBar';
import { OnlineSpaceNote } from './components/OnlineSpace';
import { NoticeBanner } from './components/SharePanel';
import { ShortcutsPanel } from './components/ShortcutsPanel';
import { Visualizer } from './components/lazyPanels';
import { Tour } from './components/Tour';
import { TrialNote } from './components/TrialNote';
import { Toolbar } from './components/Toolbar';
import { ScenesControl } from './components/ScenesControl';
import { ZoomControl } from './components/ZoomControl';
import { usePhone } from './components/usePhone';
import { appStore, useAppState, useViewOnly } from './store/appStore';
import { ChecklistPanel } from './components/ChecklistPanel';
import { ViewOnlyNote } from './components/ViewOnly';
import { PomodoroPanel } from './components/PomodoroPanel';
import { SidePanel } from './components/SidePanel';
import { CompletedPanel } from './components/CompletedPanel';
import { JournalPanel } from './components/JournalPanel';
import { HabitsPanel } from './components/HabitsPanel';
import { CalendarPanel } from './components/CalendarPanel';
import { PanelResizeHandle } from './components/PanelResizeHandle';
import { ExpandPanelIcon } from './components/icons';
import { clampPanelWidth, expandedMonthWidth, expandedSplitWidths, PANEL_MIN } from './model/calendar';
import { panelWidths, usePanelWidths } from './store/panelWidths';
import { calendar } from './store/calendar';
import { canBackUpToFolder, folderBackup } from './store/folderBackup';
import { announce } from './store/announce';
import { useShortcuts } from './components/useShortcuts';
import { useDropPaste } from './components/useDropPaste';
import { useLaunch } from './components/useLaunch';

/** What a panel's resize strip is called: "Resize journal". */
const RESIZE_NAME = { history: 'version history', pomodoro: 'focus timer', completed: 'completed', journal: 'journal', habits: 'habits' } as const;
const closeSidePanel = () => appStore.toggleSidePanel('pomodoro');
const closeCalendar = () => appStore.toggleSidePanel('calendar');
const closeCompleted = () => appStore.closeCompleted();
const closeJournal = () => appStore.toggleSidePanel('journal');
const closeHabits = () => appStore.toggleSidePanel('habits');

/**
 * `onSignOut` and `saveNote` ("Saving…" / "Saved" / offline) are given on the published site, where
 * the board is synced to its owner's account. Every Sign out on the board (toolbar, folded ⋯, phone ⋯)
 * asks first (owner request, 2026-11-12); the ones on the sign-in screen's own error cards don't.
 * `onSignIn` is given on a board tried before signing in (TrialApp.tsx).
 */
export function App({ onSignOut, onSignIn, saveNote }: { onSignOut?: () => void; onSignIn?: () => void; saveNote?: string | null }) {
  useShortcuts();
  useDropPaste();
  useLaunch();
  // Automatic backup runs while the board is up: on the published site, from when this person's boards are in until they sign out.
  useEffect(() => {
    if (!canBackUpToFolder()) return;
    folderBackup.start(appStore);
    return folderBackup.stop;
  }, []);
  // null = saving online failed (the banner shows): said aloud too, as it appears.
  useEffect(() => {
    if (saveNote === null) announce('Couldn’t save online. Changes are on this device only.');
  }, [saveNote]);
  const phone = usePhone();
  // Only "Saved" makes the reassurance true. "Saving…" is not enough (signing out sends the waiting changes
  // but doesn't wait for them to arrive), and no note at all means the board isn't synced online (the demo page).
  const allSent = saveNote === 'Saved';
  const signOut = onSignOut && (async () => {
    const body = allSent ? 'Your boards stay saved online. You can sign in again any time.' : 'Some of your latest changes haven’t been saved online yet, so they may be missing when you sign in again.';
    if (await ask({ title: 'Sign out?', body, action: 'Sign out' })) onSignOut();
  });
  const previewing = useAppState((s) => s.ui.preview !== null);
  const viewOnly = useViewOnly();
  const sidePanel = useAppState((s) => s.ui.sidePanel);
  const historyShown = useAppState((s) => s.ui.historyOpen);
  // Anything in the right-hand spot (history, the side panel) moves the corner controls aside.
  const historyOpen = historyShown || sidePanel !== null;
  // Each panel's width is the person's own (owner requests 2026-10-16 and 2026-10-20), the calendar's
  // for Week and Month separately. The CSS clamp keeps 300px of board beside it when the window shrinks.
  const calendarWidth = useSyncExternalStore(calendar.subscribe, () => calendar.get().widths[calendar.get().view]);
  const calendarView = useSyncExternalStore(calendar.subscribe, () => calendar.get().view);
  const calendarExpanded = useSyncExternalStore(calendar.subscribe, () => calendar.get().expanded && calendar.get().view === 'month');
  const calendarExpandedWidth = useSyncExternalStore(calendar.subscribe, () => calendar.get().expandedWidth);
  const others = usePanelWidths();
  const [win, setWin] = useState(window.innerWidth);
  useEffect(() => {
    const onResize = () => setWin(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // The Checklist panel on the left (owner request, 2026-11-12), open beside any panel on the right. With one
  // open there it gives way first, keeping 300px of board between the two while the window allows.
  const checklistOpen = useAppState((s) => s.ui.checklistOpen);
  // Closing the Calendar panel or entering phone layout exits temporary Month expansion without touching saved widths.
  useEffect(() => {
    if ((sidePanel !== 'calendar' || phone) && calendarExpanded) calendar.setExpanded(false);
  }, [sidePanel, phone, calendarExpanded]);
  // Closing Checklist while Month is expanded returns the expanded calendar to its default ~80% width.
  useEffect(() => {
    if (!checklistOpen && calendarExpandedWidth !== null) calendar.setExpandedWidth(null);
  }, [checklistOpen, calendarExpandedWidth]);
  const panel = sidePanel ?? (historyShown ? 'history' : null);
  // When Month is expanded beside the open Checklist on desktop, both panels meet edge-to-edge with one shared divider.
  const expandedSplit = panel === 'calendar' && calendarExpanded && checklistOpen && !phone;
  const split = expandedSplit ? expandedSplitWidths(win, calendarExpandedWidth, others.checklist) : null;
  const effectiveCalendarWidth = split ? split.right : calendarExpanded ? expandedMonthWidth(win) : calendarWidth;
  const resize =
    panel && !phone
      ? panel === 'calendar'
        ? expandedSplit
          ? { name: 'calendar', width: effectiveCalendarWidth, set: (w: number) => calendar.setExpandedWidth(w), reset: () => calendar.setExpandedWidth(null) }
          : { name: 'calendar', width: effectiveCalendarWidth, set: (w: number) => calendar.setWidth(calendar.get().view, w), reset: () => calendar.resetWidth(calendar.get().view) }
        : { name: RESIZE_NAME[panel], width: others[panel], set: (w: number) => panelWidths.set(panel, w), reset: () => panelWidths.reset(panel) }
      : null;
  // A phone shows one panel at a time: a panel opened on the right closes the checklist.
  useEffect(() => {
    if (phone && checklistOpen && historyOpen) appStore.openChecklist();
  }, [phone, checklistOpen, historyOpen]);
  // On a phone a full-screen panel covers the board and Search, so opening one closes Search.
  useEffect(() => {
    if (phone && (historyOpen || checklistOpen)) appStore.closeFind();
  }, [phone, historyOpen, checklistOpen]);
  const classes = ['app', phone && 'phone', previewing && 'previewing', viewOnly && 'view-only', historyOpen && 'history-open', checklistOpen && 'checklist-open']
    .filter(Boolean)
    .join(' ');
  const room = resize ? `max(${PANEL_MIN}px, 100vw - ${PANEL_MIN}px - var(--side-width))` : `100vw - ${PANEL_MIN}px`;
  // Each panel's strip moves only its own panel (owner request, 2026-11-19). The right panel's strip stops where
  // 300px of board would be left beside the open Checklist; only a window too narrow for both lets the Checklist
  // give way (the CSS above). `leftBeside` is the Checklist's width as shown, held back from the right panel.
  const rightShown = resize ? clampPanelWidth(resize.width, win) : 0;
  const leftShown = Math.min(clampPanelWidth(others.checklist, win), Math.max(PANEL_MIN, win - PANEL_MIN - rightShown));
  const leftBeside = checklistOpen && !phone && !expandedSplit ? Math.max(0, Math.min(leftShown, win - PANEL_MIN - rightShown)) : 0;
  const style = {
    ...(resize && { '--side-width': `clamp(${PANEL_MIN}px, ${resize.width}px, 100vw - ${PANEL_MIN}px)` }),
    ...(checklistOpen &&
      !phone && {
        '--left-width': expandedSplit
          ? `clamp(${PANEL_MIN}px, calc(100vw - var(--side-width)), 100vw - ${PANEL_MIN}px)`
          : `clamp(${PANEL_MIN}px, ${others.checklist}px, ${room})`,
      }),
  } as CSSProperties;
  const calendarActions =
    !phone && calendarView === 'month' ? (
      <button
        type="button"
        className="icon-button cal-expand-btn"
        aria-label={calendarExpanded ? 'Collapse calendar' : 'Expand calendar'}
        title={calendarExpanded ? 'Collapse calendar' : 'Expand calendar'}
        aria-pressed={calendarExpanded}
        onClick={() => calendar.setExpanded(!calendarExpanded)}
      >
        <ExpandPanelIcon expanded={calendarExpanded} />
      </button>
    ) : undefined;
  return (
    <div className={classes} style={style}>
      <LiveRegion />
      <Toolbar onSignOut={signOut} />
      <Canvas />
      {phone && <PhoneBar onSignOut={signOut} />}
      {phone && <ItemBar />}
      {phone && <ScenesControl />}
      <ZoomControl saveNote={saveNote} />
      <FindBar />
      <HistoryPanel />
      {sidePanel === 'pomodoro' && (
        <SidePanel title="Focus timer" onClose={closeSidePanel}>
          <PomodoroPanel />
        </SidePanel>
      )}
      {sidePanel === 'calendar' && (
        <SidePanel title="Google Calendar" onClose={closeCalendar} actions={calendarActions}>
          <CalendarPanel />
        </SidePanel>
      )}
      {sidePanel === 'completed' && (
        <SidePanel title="Completed" onClose={closeCompleted}>
          <CompletedPanel />
        </SidePanel>
      )}
      {sidePanel === 'journal' && (
        <JournalPanel onClose={closeJournal} />
      )}
      {sidePanel === 'habits' && (
        <SidePanel title="Habits" onClose={closeHabits}>
          <HabitsPanel />
        </SidePanel>
      )}
      {resize && <PanelResizeHandle name={resize.name} width={resize.width} beside={leftBeside} onSet={resize.set} onReset={resize.reset} />}
      {checklistOpen && <ChecklistPanel width={split ? split.left : leftShown} />}
      {checklistOpen && !phone && !expandedSplit && (
        <PanelResizeHandle
          side="left"
          name="checklist"
          width={others.checklist}
          beside={resize?.width ?? 0}
          onSet={(w) => panelWidths.set('checklist', w)}
          onReset={() => panelWidths.reset('checklist')}
        />
      )}
      <PreviewBar />
      <FormatBar />
      <ShortcutsPanel />
      <Visualizer />
      <DeleteCompleted />
      <NoticeBanner />
      <OnlineSpaceNote />
      <ViewOnlyNote />
      {onSignIn && <TrialNote onSignIn={onSignIn} />}
      <UndoToast />
      <DeleteAccountPanel />
      <FeedbackPanel />
      <FolderBackupPanel />
      <BrainDumpDialog />
      <MoveDialog />
      <AiSettingsDialog />
      <AiTidyDialog />
      <Tour />
      <CommentThread />
      <EstimatePicker />
      <CardFocusModal />
      <ItemMenu />
      <ConfirmDialog />
    </div>
  );
}
