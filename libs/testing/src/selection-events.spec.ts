import { setTimeout as nativeSetTimeout } from 'node:timers';
import { PropertySymbol, Window } from 'happy-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const task = () => new Promise<void>((resolve) => nativeSetTimeout(resolve, 0));
const windows: Window[] = [];
function fixture() {
  const window = new Window();
  windows.push(window);
  const text = window.document.createTextNode('abcdef');
  window.document.body.append(text);
  const selection = window.document.getSelection();
  if (!selection) throw new Error('Expected a document selection');
  const events: Event[] = [];
  window.document.addEventListener('selectionchange', (event) =>
    events.push(event as unknown as Event),
  );
  return { window, text, selection, events };
}
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(windows.splice(0).map((window) => window.happyDOM.close()));
});

describe('Happy DOM queued selection notifications', () => {
  it('updates immediately, coalesces changes, and fires after a task rather than a microtask', async () => {
    const { selection, text, events } = fixture();
    selection.collapse(text, 1);
    selection.collapse(text, 4);
    expect(selection.anchorOffset).toBe(4);
    expect(events).toHaveLength(0);
    await Promise.resolve();
    expect(events).toHaveLength(0);
    await task();
    expect(events).toHaveLength(1);
    expect(events[0].bubbles).toBe(false);
    expect(events[0].cancelable).toBe(false);
    selection.addRange(selection.getRangeAt(0));
    await task();
    expect(events).toHaveLength(1);
  });

  it('allows a listener to schedule a later event without reentering dispatch', async () => {
    const { window, selection, text, events } = fixture();
    let depth = 0;
    window.document.addEventListener('selectionchange', () => {
      expect(depth++).toBe(0);
      if (selection.anchorOffset === 1) selection.collapse(text, 2);
      depth--;
    });
    selection.collapse(text, 1);
    await task();
    expect(events).toHaveLength(1);
    await task();
    expect(events).toHaveLength(2);
  });

  it('keeps documents independent and explicit dispatch synchronous', async () => {
    const first = fixture();
    const second = fixture();
    first.selection.collapse(first.text, 1);
    second.selection.collapse(second.text, 2);
    first.window.document.dispatchEvent(
      new first.window.Event('selectionchange'),
    );
    expect(first.events).toHaveLength(1);
    expect(second.events).toHaveLength(0);
    await task();
    expect(first.events).toHaveLength(2);
    expect(second.events).toHaveLength(1);
  });

  it('cancels and rearms after abort, internal reset, and fake timer cleanup', async () => {
    const { window, selection, text, events } = fixture();
    selection.collapse(text, 1);
    await window.happyDOM.abort();
    await task();
    expect(events).toHaveLength(0);
    selection.collapse(text, 2);
    selection[PropertySymbol.abort]();
    selection[PropertySymbol.abort]();
    await task();
    expect(events).toHaveLength(0);
    vi.useFakeTimers();
    selection.collapse(text, 3);
    vi.clearAllTimers();
    vi.useRealTimers();
    await task();
    expect(events).toHaveLength(1);
    selection.removeAllRanges();
    selection[PropertySymbol.abort]();
    await task();
    expect(events).toHaveLength(1);
    selection.collapse(text, 4);
    await window.happyDOM.waitUntilComplete();
    expect(events).toHaveLength(2);
  });

  it('does not notify a closed or replaced document selection', async () => {
    const first = fixture();
    first.selection.collapse(first.text, 1);
    await first.window.happyDOM.close();
    const second = fixture();
    second.selection.collapse(second.text, 2);
    second.window.document.open();
    await task();
    expect(first.events).toHaveLength(0);
    expect(second.events).toHaveLength(0);
  });
});
