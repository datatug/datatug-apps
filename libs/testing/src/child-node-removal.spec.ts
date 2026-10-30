import { Window } from 'happy-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const windows: Window[] = [];
function fixture() {
  const window = new Window();
  windows.push(window);
  return window;
}
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(windows.splice(0).map((window) => window.happyDOM.close()));
});

describe('Happy DOM child removal with a public parent wrapper', () => {
  it('enters a Stencil-shaped wrapper once and retains removal lifecycle, siblings and mutation records', async () => {
    const window = fixture();
    const lifecycle: string[] = [];
    class RemovalTarget extends window.HTMLElement {
      disconnectedCallback() {
        lifecycle.push('disconnected');
      }
    }
    window.customElements.define('slot-removal-target', RemovalTarget);
    const parent = window.document.createElement('div');
    const before = window.document.createTextNode('before');
    const child = window.document.createElement('slot-removal-target');
    const after = window.document.createTextNode('after');
    parent.append(before, child, after);
    window.document.body.append(parent);
    const mutations: MutationRecord[] = [];
    const observer = new window.MutationObserver((records) =>
      mutations.push(...(records as unknown as MutationRecord[])),
    );
    observer.observe(parent, { childList: true });
    let entries = 0;
    const wrapper = vi.spyOn(parent, 'removeChild').mockImplementation((node) => {
      // Ionic's connected slot wrapper calls child.remove(). Reentry must not occur.
      if (++entries > 1) throw new Error('Public removeChild was reentered');
      expect(node).toBe(child);
      child.remove();
      return node;
    });
    expect(() => parent.removeChild(child)).not.toThrow();
    expect(wrapper).toHaveBeenCalledTimes(1);
    expect(child.parentNode).toBeNull();
    expect(child.isConnected).toBe(false);
    expect(Array.from(parent.childNodes)).toEqual([before, after]);
    expect(lifecycle).toEqual(['disconnected']);
    await window.happyDOM.waitUntilComplete();
    expect(mutations).toHaveLength(1);
    expect(mutations[0].type).toBe('childList');
    expect(mutations[0].target).toBe(parent);
    expect(Array.from(mutations[0].removedNodes)).toEqual([child]);
    expect(mutations[0].previousSibling).toBe(before);
    expect(mutations[0].nextSibling).toBe(after);
    child.remove();
    await window.happyDOM.waitUntilComplete();
    expect(wrapper).toHaveBeenCalledTimes(1);
    expect(lifecycle).toEqual(['disconnected']);
    expect(mutations).toHaveLength(1);
    observer.disconnect();
  });

  it('uses internal removal directly instead of an overridden public parent method', () => {
    const window = fixture();
    const parent = window.document.createElement('div');
    const child = window.document.createElement('span');
    parent.append(child);
    window.document.body.append(parent);
    const wrapper = vi.spyOn(parent, 'removeChild').mockImplementation(() => {
      throw new Error('Element.remove must bypass public parent.removeChild');
    });
    expect(() => child.remove()).not.toThrow();
    expect(wrapper).not.toHaveBeenCalled();
    expect(parent.childNodes).toHaveLength(0);
    expect(child.parentNode).toBeNull();
    expect(child.isConnected).toBe(false);
    expect(() => child.remove()).not.toThrow();
    expect(wrapper).not.toHaveBeenCalled();
  });
});
