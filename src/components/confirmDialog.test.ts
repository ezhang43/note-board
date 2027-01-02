// @vitest-environment happy-dom
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { ask, askInTurn, ConfirmDialog } from './ConfirmDialog';

// Interface review 181 C-L9: a question left open when the app goes away (signed out in another tab)
// must not come back after signing in again, where "Delete board" would still delete.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('a question open while the app unmounts', () => {
  it('is answered no, and is not asked again by the next dialog', async () => {
    HTMLDialogElement.prototype.showModal ??= function () {};
    HTMLDialogElement.prototype.close ??= function () {};
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(ConfirmDialog)));
    let answer: boolean | undefined;
    await act(async () => {
      void ask({ title: 'Delete “Trip”?', body: 'Everything on it goes.', action: 'Delete board' }).then((yes) => (answer = yes));
    });
    expect(host.textContent).toContain('Delete “Trip”?');
    await act(async () => root.unmount());
    expect(answer).toBe(false);

    const again = createRoot(host);
    await act(async () => again.render(createElement(ConfirmDialog)));
    expect(host.textContent).not.toContain('Delete “Trip”?');
    await act(async () => again.unmount());
  });
});

describe('a question that waits its turn', () => {
  it('opens only after the one showing is answered, and tells the person’s no from the app’s own', async () => {
    HTMLDialogElement.prototype.showModal ??= function () {};
    HTMLDialogElement.prototype.close ??= function () {};
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(ConfirmDialog)));
    const answers: unknown[] = [];
    const later = () => void askInTurn({ title: 'Add the board you tried?', body: 'It stays.', action: 'Add board', cancel: 'Not now' }).then((a) => answers.push(a));
    const press = (name: string) => act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === name)!.click());

    await act(async () => {
      void ask({ title: 'Delete “Trip”?', body: 'Everything on it goes.', action: 'Delete board' }).then((a) => answers.push(a));
      later();
    });
    expect(host.textContent).toContain('Delete “Trip”?');
    await press('Delete board');
    expect(answers).toEqual([true]);
    expect(host.textContent).toContain('Add the board you tried?');
    await press('Not now');
    expect(answers).toEqual([true, false]);

    // Another question takes its place, or the app goes away: nobody answered it.
    await act(async () => later());
    await act(async () => void ask({ title: 'Delete “Trip”?', body: 'Everything on it goes.', action: 'Delete board' }));
    expect(answers).toEqual([true, false, null]);
    await press('Cancel');
    await act(async () => later());
    await act(async () => root.unmount());
    expect(answers).toEqual([true, false, null, null]);

    // Signed out while it waited: it isn't kept for whoever signs in next.
    const again = createRoot(host);
    await act(async () => again.render(createElement(ConfirmDialog)));
    let signedIn = true;
    await act(async () => {
      void ask({ title: 'Delete “Trip”?', body: 'Everything on it goes.', action: 'Delete board' });
      void askInTurn({ title: 'Add the board you tried?', body: 'It stays.', action: 'Add board' }, () => signedIn).then((a) => answers.push(a));
    });
    signedIn = false;
    await press('Cancel');
    expect(host.textContent).toBe('');
    expect(answers).toEqual([true, false, null, null, null]);
    await act(async () => again.unmount());
    host.remove();
  });
});
