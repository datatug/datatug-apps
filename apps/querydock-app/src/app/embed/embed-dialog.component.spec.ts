import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { SAMPLE_SNAPSHOT } from '../sample';
import { EmbedDialogComponent } from './embed-dialog.component';
import { decodeEmbedFragment } from './fragment';

const PINNED = 'https://querydock.run/sql/abcdefghijklmnop/3';
async function mount(inputs: Record<string, unknown>) {
  await TestBed.configureTestingModule({
    imports: [EmbedDialogComponent],
  }).compileComponents();
  const fixture = TestBed.createComponent(EmbedDialogComponent);
  fixture.componentRef.setInput('snapshot', SAMPLE_SNAPSHOT);
  for (const [name, value] of Object.entries(inputs))
    fixture.componentRef.setInput(name, value);
  fixture.detectChanges();
  await vi.waitFor(() =>
    expect(fixture.componentInstance.full()).not.toBeNull(),
  );
  await fixture.whenStable();
  return fixture;
}
const text = (fixture: ComponentFixture<EmbedDialogComponent>) =>
  (fixture.nativeElement as HTMLElement).textContent ?? '';
const area = (fixture: ComponentFixture<EmbedDialogComponent>) =>
  (fixture.nativeElement as HTMLElement).querySelector('textarea');
const buttons = (fixture: ComponentFixture<EmbedDialogComponent>) =>
  [
    ...(fixture.nativeElement as HTMLElement).querySelectorAll('ion-button'),
  ].map((b) => b.textContent?.trim());

describe('Embed dialog', () => {
  it('saved and unchanged: opens on the pinned short link, the full link one click away', async () => {
    const fixture = await mount({ shortUrl: PINNED, signedIn: true });
    const dialog = fixture.componentInstance;
    expect(dialog.form()).toBe('short');
    expect(area(fixture)?.value).toContain(`src="${PINNED}/embed"`);
    expect(text(fixture)).toContain('Short link · saved');
    // The short link keeps every query, so no active-only note.
    expect(text(fixture)).not.toContain('Only the active query');
    expect(text(fixture)).toContain('Links to saved revision 3.');
    expect(text(fixture)).not.toContain('Save first');
    expect(text(fixture)).not.toContain('Sign in to save');
    dialog.selectTab('markdown');
    await fixture.whenStable();
    const markdown = area(fixture)?.value ?? '';
    expect(markdown.startsWith('```sql\n')).toBe(true);
    expect(
      markdown.endsWith(
        `\n\`\`\`\n\n[▶ Run this query on QueryDock.run](${PINNED})`,
      ),
    ).toBe(true);
    dialog.selectTab('link');
    await fixture.whenStable();
    expect(area(fixture)?.value).toBe(PINNED);
    dialog.selectForm('full');
    await fixture.whenStable();
    expect(area(fixture)?.value).toMatch(/^https:\/\/querydock\.run\/sql\/#/);
    expect(text(fixture)).toContain('nothing is uploaded');
    const fragment = new URL(area(fixture)?.value ?? '').hash;
    expect((await decodeEmbedFragment(fragment)).snapshot.queries[0].sql).toBe(
      SAMPLE_SNAPSHOT.queries.find(
        (q) => q.id === SAMPLE_SNAPSHOT.activeQueryId,
      )?.sql,
    );
  });

  it('unsaved and signed in: full link selected, Save first switches to short after success', async () => {
    const fixture = await mount({ shortUrl: null, signedIn: true });
    const dialog = fixture.componentInstance;
    const save = vi.fn();
    dialog.saveRequested.subscribe(save);
    expect(dialog.form()).toBe('full');
    expect(text(fixture)).toContain('Save first to get a short link');
    expect(area(fixture)?.value).toContain(
      'src="https://querydock.run/sql/embed#',
    );
    const saveButton = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll(
        '.save-first ion-button',
      ),
    ][0] as HTMLElement;
    expect(saveButton.textContent?.trim()).toBe('Save');
    saveButton.click();
    expect(save).toHaveBeenCalledTimes(1);
    // A cancelled or failed save leaves the full form and the suggestion.
    fixture.componentRef.setInput('saving', true);
    await fixture.whenStable();
    expect(text(fixture)).toContain('Saving…');
    fixture.componentRef.setInput('saving', false);
    fixture.componentRef.setInput(
      'message',
      'Sign-in cancelled. Browser edits are unchanged.',
    );
    await fixture.whenStable();
    expect(dialog.form()).toBe('full');
    expect(text(fixture)).toContain('Sign-in cancelled');
    // A successful save makes the exact revision available: switch to short.
    fixture.componentRef.setInput('message', '');
    fixture.componentRef.setInput('shortUrl', PINNED);
    await fixture.whenStable();
    expect(dialog.form()).toBe('short');
    expect(area(fixture)?.value).toContain(`src="${PINNED}/embed"`);
    expect(text(fixture)).not.toContain('Save first');
  });

  it('unsaved and signed out: only the full link, no sign-in or Save button, one quiet line', async () => {
    const fixture = await mount({ shortUrl: null, signedIn: false });
    const dialog = fixture.componentInstance;
    expect(dialog.form()).toBe('full');
    expect(buttons(fixture)).toEqual(['Close', 'Copy']);
    expect(text(fixture)).not.toContain('Short link · saved');
    expect(text(fixture)).not.toContain('Save first');
    const quiet = (fixture.nativeElement as HTMLElement).querySelectorAll(
      '.quiet:not(.active-only)',
    );
    expect(quiet).toHaveLength(1);
    // The two-query sample stays readable: only its active query is embedded.
    expect(area(fixture)?.value).toContain(
      'src="https://querydock.run/sql/embed#engine=postgres&title=',
    );
    const note = (fixture.nativeElement as HTMLElement).querySelectorAll(
      '.active-only',
    );
    expect(note).toHaveLength(1);
    expect(note[0].textContent?.trim()).toBe(
      'Only the active query is included.',
    );
    expect(quiet[0].textContent?.trim()).toBe(
      'Sign in to save and get short links.',
    );
    dialog.selectForm('short');
    expect(dialog.form()).toBe('full');
    const writeText = vi.fn().mockResolvedValue(undefined);
    const old = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    try {
      await dialog.copy();
      expect(writeText).toHaveBeenCalledWith(area(fixture)?.value);
      await fixture.whenStable();
      expect(text(fixture)).toContain('Copied');
    } finally {
      if (old) Object.defineProperty(navigator, 'clipboard', old);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('invalid edits show no code and no Save suggestion; Russian labels are complete', async () => {
    const fixture = await mount({
      invalid: true,
      signedIn: true,
      locale: 'ru',
    });
    expect(area(fixture)).toBeNull();
    expect(text(fixture)).toContain('Исправьте отмеченные ошибки');
    expect(text(fixture)).not.toContain('Сохраните, чтобы');
    expect(text(fixture)).toContain('Встроить этот запрос');
  });
});
