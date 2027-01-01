// @vitest-environment happy-dom
import { act, createElement, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
