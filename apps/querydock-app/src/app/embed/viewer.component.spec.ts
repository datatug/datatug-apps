import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { snapshotDigest } from '@datatug/querydock';
import { SAMPLE_SNAPSHOT } from '../sample';
import { EmbedViewer } from './viewer.component';

describe('saved revision embed preparation', () => {
  it.each([
    ['en', 'Preparing schema and seed data…'],
    ['ru', 'Подготовка схемы и данных…'],
  ])(
    'renders the preparation phase in %s without changing the saved snapshot',
    async (language, expected) => {
      const locale = vi
        .spyOn(navigator, 'language', 'get')
        .mockReturnValue(language);
      const id = 'public_abcdefghijklmnop';
      const digest = await snapshotDigest(SAMPLE_SNAPSHOT);
      const fetcher = vi.fn(async () =>
        Response.json({ id, revision: 1, digest, snapshot: SAMPLE_SNAPSHOT }),
      );
      vi.stubGlobal('fetch', fetcher);
      history.replaceState(null, '', `/sql/${id}/1/embed`);
      await TestBed.configureTestingModule({
        imports: [EmbedViewer],
      }).compileComponents();
      const fixture = TestBed.createComponent(EmbedViewer);
      fixture.detectChanges();
      try {
        const viewer = fixture.componentInstance;
        await vi.waitFor(() => expect(viewer.snapshot()).not.toBeNull());
        await fixture.whenStable();
        const snapshot = viewer.snapshot();
        viewer.phase.set('preparing');
        await fixture.whenStable();
        const root = fixture.nativeElement as HTMLElement;
        expect(root.querySelector('[role=status]')?.textContent).toContain(
          expected,
        );
        const buttons = Array.from(root.querySelectorAll('ion-button'));
        expect(
          buttons.find(
            (button) => button.textContent?.trim() === viewer.labels.run,
          )?.disabled,
        ).toBe(true);
        expect(
          buttons.some(
            (button) => button.textContent?.trim() === viewer.labels.cancel,
          ),
        ).toBe(true);
        viewer.cancel();
        await fixture.whenStable();
        expect(viewer.phase()).toBeNull();
        expect(viewer.snapshot()).toBe(snapshot);
        expect(viewer.result()).toBeNull();
        expect(fetcher).toHaveBeenCalledTimes(1);
      } finally {
        fixture.destroy();
        locale.mockRestore();
        vi.unstubAllGlobals();
        history.replaceState(null, '', '/');
      }
    },
  );
});
