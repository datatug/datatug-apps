import {Window} from 'happy-dom';
import {describe, expect, it, vi} from 'vitest';

describe('Happy DOM child removal with a slot relocation override', () => {
  it('uses native removal bookkeeping without reentering the public parent override', async () => {
    const window = new Window();
    try {
      const parent = window.document.createElement('div');
      const child = window.document.createElement('span');
      window.document.body.append(parent);
      parent.append(child);
      const observer = new window.MutationObserver(() => undefined);
      observer.observe(parent, {childList: true});
      // Stencil delegates public removeChild() to the slotted child's remove().
      // Native child.remove() must not recursively invoke that public method.
      const relocation = vi.spyOn(parent, 'removeChild').mockImplementation(node => {
        (node as typeof child).remove();
        return node;
      });
      child.remove();
      expect(relocation).not.toHaveBeenCalled();
      expect(child.parentNode).toBeNull();
      expect(parent.children).toHaveLength(0);
      const records = observer.takeRecords();
      expect(records).toHaveLength(1);
      expect(Array.from(records[0].removedNodes)).toEqual([child]);
      observer.disconnect();
    } finally {
      await window.happyDOM.close();
    }
  });
});
