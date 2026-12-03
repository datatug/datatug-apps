import { History } from './pipeline-history';

describe('History', () => {
  it('undoes and redoes in order', () => {
    const history = new History('a');
    history.push('b');
    history.push('c');
    expect(history.canUndo).toBe(true);
    expect(history.undo()).toBe('b');
    expect(history.undo()).toBe('a');
    expect(history.undo()).toBeUndefined();
    expect(history.canUndo).toBe(false);
    expect(history.redo()).toBe('b');
    expect(history.redo()).toBe('c');
    expect(history.redo()).toBeUndefined();
    expect(history.value).toBe('c');
  });

  it('drops what could be redone once a new edit is made', () => {
    const history = new History(1);
    history.push(2);
    history.undo();
    history.push(3);
    expect(history.canRedo).toBe(false);
    expect(history.undo()).toBe(1);
  });

  it('records nothing for the same snapshot', () => {
    const snapshot = { n: 1 };
    const history = new History(snapshot);
    expect(history.push(snapshot)).toBe(false);
    expect(history.canUndo).toBe(false);
  });

  it('collapses a burst of edits with one key into one step', () => {
    let now = 0;
    const history = new History('', { now: () => now, mergeWindowMs: 1000 });
    for (const text of ['h', 'he', 'hel']) {
      now += 100;
      history.push(text, 'param:expr');
    }
    expect(history.depth).toBe(1);
    expect(history.undo()).toBe('');
    expect(history.redo()).toBe('hel');
  });

  it('starts a new step for another key, after a pause, and after an undo', () => {
    let now = 0;
    const history = new History(0, { now: () => now, mergeWindowMs: 1000 });
    history.push(1, 'a');
    history.push(2, 'b');
    expect(history.depth).toBe(2);
    now += 5000;
    history.push(3, 'b');
    expect(history.depth).toBe(3);
    history.undo();
    history.push(4, 'b');
    expect(history.depth).toBe(3);
    expect(history.undo()).toBe(2);
  });

  it('forgets the oldest steps past its limit', () => {
    const history = new History(0, { limit: 3 });
    for (let n = 1; n <= 10; n++) history.push(n);
    expect(history.depth).toBe(3);
    history.undo();
    history.undo();
    expect(history.undo()).toBe(7);
    expect(history.undo()).toBeUndefined();
  });

  it('starts over on reset', () => {
    const history = new History(0);
    history.push(1);
    history.undo();
    history.reset(9);
    expect([history.value, history.canUndo, history.canRedo]).toEqual([9, false, false]);
  });
});
