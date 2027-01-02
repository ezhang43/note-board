import { createContext, useSyncExternalStore } from 'react';
import { isBlank } from '../model/templates';
import { useAppState } from '../store/appStore';
import { listView } from '../store/listView';
import { usePhone } from './usePhone';

/** Whether the List button is on (pressed), whatever the board or the window's size. */
export const useListOn = () => useSyncExternalStore(listView.subscribe, listView.get, listView.get);

/**
 * Whether the board is drawn as a list now (owner request 2027-01-02): the List button is on, on a phone.
 * An empty board shows its template picks as usual, and a public page has no List button.
 */
export function useListView() {
  const on = useListOn();
  const phone = usePhone();
  const can = useAppState((s) => !s.ui.publicView && !isBlank(s.board));
  return on && phone && can;
}

/** True for the cards and containers drawn in the list. */
export const InListView = createContext(false);
