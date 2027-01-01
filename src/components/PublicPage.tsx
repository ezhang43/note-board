import { useEffect, useState } from 'react';
import '../appFonts';
import { shownName } from '../model/board';
import { ZOOM_STEP } from '../model/constants';
import { copyPageLink, parsePublicId, readPublicPage } from '../model/publicPage';
import { BOARD_NAME_KEY } from '../model/search';
import { zoomLabel } from '../model/view';
import { appStore, useAppState } from '../store/appStore';
import type { PublicPageReader } from '../store/publicPage';
import { Canvas } from './Canvas';
import { CardFocusModal } from './CardFocusModal';
import { FindBar } from './FindBar';
import { FindMarks } from './FindMarks';
import { ScenesControl } from './ScenesControl';
import { EyeIcon, FitIcon, MinusIcon, MoonIcon, PlusIcon, SearchIcon } from './icons';
import { LiveRegion } from './LiveRegion';
import { usePhone } from './usePhone';
import { useShortcuts } from './useShortcuts';

type Status = 'loading' | 'ready' | 'unpublished' | 'error';

/**
 * Signed-out public read-only page (`p/index.html`, job 378, H10).
 * Shows a single published board live with zero editing controls, zero sign-in prompts,
 * and zero analytics. When unpublished (on open or live), clears board state immediately
 * and displays "This page isn’t published."
 */
export function PublicPage({ reader }: { reader: PublicPageReader }) {
  const pid = typeof location !== 'undefined' ? parsePublicId(location.search) : null;
  const [status, setStatus] = useState<Status>(pid ? 'loading' : 'unpublished');
  const [allowCopy, setAllowCopy] = useState(false);

  useEffect(() => {
    if (!pid) {
      appStore.clearPublicBoard();
      document.title = 'BusyAnts';
      setAllowCopy(false);
      setStatus('unpublished');
      return;
    }
    setStatus('loading');
    const stop = reader.watchPublic(
      pid,
      (doc) => {
        const payload = readPublicPage(doc?.data ?? null);
        if (!payload) {
          appStore.clearPublicBoard();
          document.title = 'BusyAnts';
          setAllowCopy(false);
          setStatus('unpublished');
          return;
        }
        appStore.setPublicBoard(payload.board, payload.subBoards);
        document.title = `${shownName(payload.board.name)} — BusyAnts`;
        setAllowCopy(payload.allowCopy === true);
        setStatus('ready');
      },
      (e) => {
        const code = (e as { code?: string })?.code;
        appStore.clearPublicBoard();
        document.title = 'BusyAnts';
        setAllowCopy(false);
        setStatus(code === 'permission-denied' || code === 'not-found' ? 'unpublished' : 'error');
      },
    );
    return stop;
  }, [pid, reader]);

  if (status === 'ready') return <PublicBoardView pid={pid!} allowCopy={allowCopy} />;

  const base = import.meta.env.BASE_URL;
  return (
    <main className="sign-in public-state">
      <div className="sign-in-panel">
        <img className="sign-in-logo" src={`${base}busyants-icon.svg`} alt="" width={56} height={56} />
        {status === 'loading' && <p className="sign-in-text">Opening page…</p>}
        {status === 'unpublished' && (
          <>
            <h1 className="public-state-title">This page isn’t published.</h1>
            <p className="sign-in-text">It may have been turned off by its owner, or the link may be wrong.</p>
          </>
        )}
        {status === 'error' && (
          <>
            <h1 className="public-state-title">This page couldn’t be loaded.</h1>
            <p className="sign-in-text">Check your connection and try again.</p>
            <button type="button" className="tb-button" onClick={() => location.reload()}>
              Try again
            </button>
          </>
        )}
      </div>
    </main>
  );
}

function PublicBoardView({ pid, allowCopy }: { pid: string; allowCopy: boolean }) {
  useShortcuts();
  const phone = usePhone();
  const name = useAppState((s) => shownName(s.board.name));
  const zoom = useAppState((s) => s.view.zoom);
  const theme = useAppState((s) => s.view.theme);
  const findOpen = useAppState((s) => s.ui.find !== null);
  const findAll = useAppState((s) => s.ui.find?.all ?? false); // board names are searched only on All boards
  const base = import.meta.env.BASE_URL;

  return (
    <div className={['app', phone && 'phone', 'view-only', 'public-page'].filter(Boolean).join(' ')}>
      <LiveRegion />
      <header className={['toolbar', phone && 'phone', 'public-toolbar'].filter(Boolean).join(' ')}>
        <img className="public-toolbar-logo" src={`${base}busyants-icon.svg`} alt="" width={24} height={24} />
        <h1 className="public-board-title">{findAll ? <FindMarks find={BOARD_NAME_KEY} text={name} /> : name}</h1>
        <span className="role-badge" title="This is a read-only published page.">
          <EyeIcon />
          View only
        </span>
        <div className="public-toolbar-right">
          {allowCopy && (
            <a className="tb-button public-copy-btn" href={copyPageLink(base, pid)} aria-label="Copy to my BusyAnts">
              {phone ? 'Copy' : 'Copy to my BusyAnts'}
            </a>
          )}
          <button
            type="button"
            className="tb-button icon-only quiet"
            aria-label="Search"
            title="Search the board (Ctrl+F)"
            aria-pressed={findOpen}
            onClick={() => (findOpen ? appStore.closeFind() : appStore.openFind())}
          >
            <SearchIcon />
          </button>
          <button
            type="button"
            className="tb-button icon-only quiet"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-pressed={theme === 'dark'}
            onClick={appStore.toggleTheme}
          >
            <MoonIcon />
          </button>
        </div>
      </header>
      <Canvas />
      {phone && <ScenesControl />}
      {!phone && (
        <div className="corner-controls">
          <ScenesControl />
          <div className="zoom-control" role="group" aria-label="Zoom">
            <button type="button" aria-label="Fit to screen" title="Fit to screen (Shift+1)" onClick={appStore.fitToScreen}>
              <FitIcon />
            </button>
            <button type="button" aria-label="Zoom out" title="Zoom out (Ctrl+−)" onClick={() => appStore.zoomAtCentre(1 / ZOOM_STEP)}>
              <MinusIcon />
            </button>
            <button type="button" className="zoom-label" aria-label={`Reset zoom (${zoomLabel(zoom)})`} title="Reset zoom (Ctrl+0)" onClick={appStore.resetZoom}>
              {zoomLabel(zoom)}
            </button>
            <button type="button" aria-label="Zoom in" title="Zoom in (Ctrl+=)" onClick={() => appStore.zoomAtCentre(ZOOM_STEP)}>
              <PlusIcon />
            </button>
          </div>
        </div>
      )}
      <FindBar />
      <CardFocusModal />
    </div>
  );
}
