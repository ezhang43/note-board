// @vitest-environment happy-dom
import { act, createElement, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBoard } from '../model/board';
import { NO_LINKS } from '../store/collab';
import { appStore } from '../store/appStore';
import { ConfirmDialog } from './ConfirmDialog';
import { useLaunch } from './useLaunch';

// Something shared from another app is kept in the page's address until the person answers the question.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
HTMLDialogElement.prototype.showModal ??= function () {};
HTMLDialogElement.prototype.close ??= function () {};

const Launch = () => (useLaunch(), createElement(Fragment, null, createElement(ConfirmDialog)));
const host = document.createElement('div');
document.body.append(host);
let root = createRoot(host);
const tick = () => act(async () => void (await new Promise((r) => setTimeout(r, 5))));
const open = async () => {
  root = createRoot(host);
  await act(async () => root.render(createElement(Launch)));
  await tick();
};
const press = (name: string) => act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === name)!.click());
const texts = () => Object.values(appStore.getState().board.cards).map((c) => (c.kind === 'note' ? c.text : c.kind));

beforeEach(() => history.replaceState(null, '', '/?share-title=&share-text=Buy+milk&share-url='));
afterEach(async () => {
  await act(async () => root.unmount());
  appStore.setShares([], true);
  appStore.setPublished({}, true);
  while (appStore.getState().ui.canUndo) appStore.undo();
});

describe('something shared from another app', () => {
  it('is asked about again when the board went away before an answer (signed out in another tab)', async () => {
    await open();
    expect(host.textContent).toContain('Buy milk');
    await act(async () => root.unmount());
    expect(location.search).toContain('Buy+milk');
    expect(texts()).toEqual([]);
    await open();
    await press('Add');
    expect(texts()).toEqual(['Buy milk']);
    expect(location.search).toBe('');
  });

  it('Cancel is an answer', async () => {
    await open();
    await press('Cancel');
    expect(texts()).toEqual([]);
    expect(location.search).toBe('');
  });

  it('waits until it is known which boards other people see', async () => {
    appStore.setShares([], false);
    appStore.setPublished({}, false);
    await open();
    await act(async () => appStore.setShares([], true));
    expect(host.textContent).toBe('');
    await act(async () => appStore.setPublished({ [appStore.getState().boards.open]: 'pid' }, true));
    expect(host.textContent).toContain('This board has a public page');
  });

  it('asks again when the board became public while the question was open', async () => {
    await open();
    await act(async () => appStore.setPublished({ [appStore.getState().boards.open]: 'pid' }, true));
    await press('Add');
    expect(texts()).toEqual([]);
    expect(host.textContent).toContain('This board has a public page');
    await press('Add');
    expect(texts()).toEqual(['Buy milk']);
  });
});

describe('a shortcut on the app’s icon', () => {
  it('Brain dump leaves a board that may only be viewed for the person’s own first board', async () => {
    const { home } = appStore.getState().boards;
    const theirs = appStore.addBoardFromCopy(createBoard());
    appStore.openBoard(theirs);
    appStore.setShares([{ id: 's1', root: theirs, boards: [theirs], owner: false, ownerUid: 'sam', people: [], links: NO_LINKS, role: 'view' }], true);
    expect(appStore.viewOnly()).toBe(true);
    history.replaceState(null, '', '/?open=brain-dump');
    await open();
    expect(appStore.getState().boards.open).toBe(home);
    expect(appStore.getState().ui.brainDumpOpen).toBe(true);
    expect(location.search).toBe('');
    appStore.closeBrainDump();
  });

  it('waits until it is known which boards are shared, so the right Journal opens', async () => {
    appStore.setShares([], false);
    history.replaceState(null, '', '/?open=journal');
    await open();
    expect(appStore.getState().ui.sidePanel).toBeNull();
    expect(location.search).toBe('?open=journal');
    await act(async () => appStore.setShares([], true));
    expect(appStore.getState().ui.sidePanel).toBe('journal');
    expect(location.search).toBe('');
  });
});
