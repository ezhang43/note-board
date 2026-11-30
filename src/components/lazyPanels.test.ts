import { afterEach, describe, expect, it } from 'vitest';
import { collab } from '../sync/collabSession';
import { showLoadFailedNotice } from './lazyPanels';

afterEach(() => collab.setNotice(null));

describe('the Visualizer load-failed notice', () => {
  it('shows when no notice is showing', () => {
    showLoadFailedNotice();
    expect(collab.notice()).toMatch(/Visualizer/);
  });
  it('never covers a notice that is already showing', () => {
    collab.setNotice('Share stopped');
    showLoadFailedNotice();
    expect(collab.notice()).toBe('Share stopped');
  });
});
