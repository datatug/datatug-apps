import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject } from 'rxjs';
import { SOURCE_ADAPTER_REGISTRATIONS } from './source-workspace-contract';
import { SourceEntriesComponent } from './source-entries.component';

const context = vi.hoisted(() => ({ page: undefined as unknown }));
vi.mock('../detective/detective-page-context', () => ({
  useDetectivePageContext: () => context.page,
}));

describe('neutral source discovery lifetime', () => {
  it('does not render an empty Source actions heading without an authenticated source context', async () => {
    const discover = vi.fn();
    context.page = {
      ref: () => ({ storeId: 'firestore', spaceID: 'S1', projectId: 'p' }),
      identity: () => undefined,
      context: () => undefined,
      currentEnvironment: () => undefined,
      detectiveRoutesOpen: () => true,
      scopeChanges$: new Subject(),
    };
    TestBed.configureTestingModule({
      imports: [SourceEntriesComponent],
      providers: [provideRouter([]), {
        provide: SOURCE_ADAPTER_REGISTRATIONS,
        useValue: [{sourceId: 'dataset-copy', discover}],
      }],
    });
    const fixture = TestBed.createComponent(SourceEntriesComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('section')).toBeNull();
    expect(discover).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('rejects ignored-abort discovery from the old actor and clears links immediately on scope replacement', async () => {
    const actor = signal('actor-a'),
      changes = new Subject<string | undefined>(),
      pending: {
        actor: string;
        abort: AbortSignal;
        resolve: (value: { title: string }) => void;
      }[] = [];
    context.page = {
      ref: () => ({ storeId: 'firestore', spaceID: 'S1', projectId: 'p' }),
      identity: actor,
      context: () => ({ principal: actor() }),
      currentEnvironment: () => undefined,
      detectiveRoutesOpen: () => true,
      scopeChanges$: changes,
    };
    TestBed.configureTestingModule({
      imports: [SourceEntriesComponent],
      providers: [
        provideRouter([]),
        {
          provide: SOURCE_ADAPTER_REGISTRATIONS,
          useValue: [
            {
              sourceId: 'dataset-copy',
              discover: (scope: { actor: string }, abort: AbortSignal) =>
                new Promise<{ title: string }>((resolve) =>
                  pending.push({ actor: scope.actor, abort, resolve }),
                ),
            },
          ],
        },
      ],
    });
    const fixture = TestBed.createComponent(SourceEntriesComponent);
    fixture.detectChanges();
    expect(pending[0].actor).toBe('actor-a');
    actor.set('actor-b');
    changes.next(undefined);
    fixture.detectChanges();
    expect(pending[0].abort.aborted).toBe(true);
    pending[0].resolve({ title: 'Private old source' });
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain(
      'Private old source',
    );
    expect(fixture.nativeElement.querySelector('a')).toBeNull();
    pending[1].resolve({ title: 'Current source' });
    await fixture.whenStable();
    await vi.waitFor(() =>
      expect(fixture.nativeElement.textContent).toContain('Current source'),
    );
    actor.set('actor-c');
    changes.next(undefined);
    expect(fixture.componentInstance.entries()).toEqual([]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a')).toBeNull();
    fixture.destroy();
    pending[2].resolve({ title: 'Late destroyed source' });
    await Promise.resolve();
    expect(pending[2].abort.aborted).toBe(true);
  });

  it('renders nothing, not an empty "Source actions" heading, while checking or when no source applies', async () => {
    const changes = new Subject<string | undefined>();
    let resolve: (value: undefined) => void = () => undefined;
    context.page = {
      ref: () => ({ storeId: 'firestore', projectId: 'p' }),
      identity: () => 'actor-a',
      context: () => ({ principal: 'actor-a' }),
      currentEnvironment: () => undefined,
      detectiveRoutesOpen: () => true,
      scopeChanges$: changes,
    };
    TestBed.configureTestingModule({
      imports: [SourceEntriesComponent],
      providers: [
        provideRouter([]),
        {
          provide: SOURCE_ADAPTER_REGISTRATIONS,
          useValue: [
            {
              sourceId: 'dataset-copy',
              discover: () =>
                new Promise<undefined>((done) => (resolve = done)),
            },
          ],
        },
      ],
    });
    const fixture = TestBed.createComponent(SourceEntriesComponent);
    fixture.detectChanges();
    expect(fixture.componentInstance.loading()).toBe(true);
    expect(fixture.nativeElement.textContent).not.toContain('Source actions');
    resolve(undefined);
    await vi.waitFor(() =>
      expect(fixture.componentInstance.unavailable()).toBe(true),
    );
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('section')).toBeNull();
  });

  it('discovers nothing on a DataTug Cloud project, and discovers once the summary says Detective/Shipping project', async () => {
    const open = signal(false);
    const discovered: string[] = [];
    context.page = {
      ref: () => ({ storeId: 'firestore', spaceID: 'S1', projectId: 'p' }),
      identity: () => 'actor-a',
      context: () => ({ principal: 'actor-a' }),
      currentEnvironment: () => undefined,
      detectiveRoutesOpen: open,
      scopeChanges$: new Subject<string | undefined>(),
    };
    TestBed.configureTestingModule({
      imports: [SourceEntriesComponent],
      providers: [
        provideRouter([]),
        {
          provide: SOURCE_ADAPTER_REGISTRATIONS,
          useValue: [
            {
              sourceId: 'shipping-working-copy',
              discover: async (scope: { actor: string }) => {
                discovered.push(scope.actor);
                return { title: 'Shipping working copy' };
              },
            },
          ],
        },
      ],
    });
    const fixture = TestBed.createComponent(SourceEntriesComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(discovered).toEqual([]);
    expect(fixture.componentInstance.loading()).toBe(false);
    expect(fixture.nativeElement.querySelector('section')).toBeNull();
    open.set(true);
    await vi.waitFor(() =>
      expect(fixture.nativeElement.textContent).toContain(
        'Shipping working copy',
      ),
    );
    expect(discovered).toEqual(['actor-a']);
  });
});
