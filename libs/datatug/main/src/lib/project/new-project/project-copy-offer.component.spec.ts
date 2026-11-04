import { provideMockErrorLogger } from '../../testing/error-logger.spec-helper';
import { NavigationStart, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectCopyOfferComponent } from './project-copy-offer.component';
import { LocalDemoDbService } from '../../demo-sqlite/local-demodb.service';
import { demoSqliteCatalog } from '../../queries/demo-sqlite-catalog';
import { ProjectMutationService } from '../../services/project/project-mutation.service';
async function setup(dataset = 'demo') {
  const navigate = vi.fn(async () => undefined);
  const navigation = new Subject<NavigationStart>();
  const runtimeSession = {
    entry: demoSqliteCatalog.chinook,
    state: () => ({ kind: 'ready' }),
    export: vi.fn(async () => new Uint8Array([83, 81, 76])),
  };
  await TestBed.configureTestingModule({
    imports: [ProjectCopyOfferComponent],
    providers: [
      provideMockErrorLogger(),
      { provide: Router, useValue: { events: navigation } },
      { provide: LocalDemoDbService, useValue: { peek: () => runtimeSession } },
    ],
  })
    .overrideComponent(ProjectCopyOfferComponent, {
      set: {
        providers: [
          { provide: ProjectMutationService, useValue: { fork: navigate } },
        ],
      },
    })
    .compileComponents();
  const fixture = TestBed.createComponent(ProjectCopyOfferComponent);
  fixture.componentRef.setInput('dataset', dataset);
  fixture.detectChanges();
  return {
    fixture,
    navigation,
    runtimeSession,
    component: fixture.componentInstance,
    navigate,
  };
}
beforeEach(() => sessionStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
describe('project copy offer', () => {
  it('uses the native fork handoff without materializing individual project files', async () => {
    const h = await setup();
    await h.component.copyToGithub();
    expect(h.navigate).toHaveBeenCalledOnce();
  });
  it('remembers dismissal across component recreation and scopes it to the dataset', async () => {
    const h = await setup('northwind');
    h.component.dismiss();
    h.fixture.destroy();
    const recreated = TestBed.createComponent(ProjectCopyOfferComponent);
    recreated.componentRef.setInput('dataset', 'northwind');
    recreated.detectChanges();
    expect(recreated.componentInstance.expanded()).toBe(false);
    recreated.componentRef.setInput('dataset', 'chinook');
    recreated.detectChanges();
    expect(recreated.componentInstance.expanded()).toBe(true);
    recreated.componentRef.setInput('dataset', 'northwind');
    recreated.detectChanges();
    expect(recreated.componentInstance.expanded()).toBe(false);
    recreated.componentInstance.reopen();
    await recreated.whenStable();
    expect(
      recreated.nativeElement.querySelector(
        '[data-testid=project-copy-github]',
      ),
    ).not.toBeNull();
    expect(
      recreated.nativeElement.querySelector('[data-testid=project-copy-local]'),
    ).not.toBeNull();
  });

  it('downloads the active edited bytes with a safe filename and releases the URL', async () => {
    const h = await setup('chinook');
    h.runtimeSession.export.mockResolvedValueOnce(
      new Uint8Array([99, 83, 81, 76, 88]).subarray(1, 4),
    );
    vi.useFakeTimers();
    const create = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:edited');
    const revoke = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => undefined);
    let filename = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      filename = this.download;
    });
    await h.component.download();
    expect(h.runtimeSession.export).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith(expect.any(Blob));
    const blob = create.mock.calls[0][0] as Blob;
    expect(blob.size).toBe(3);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(
      new Uint8Array([83, 81, 76]),
    );
    expect(filename).toBe('chinook-edited.sqlite');
    expect(h.component.downloadMessage()).toContain('Your edits remain');
    await vi.advanceTimersByTimeAsync(1000);
    expect(revoke).toHaveBeenCalledWith('blob:edited');
  });

  it('prevents concurrent exports and drops a late export after dismissal', async () => {
    const h = await setup('chinook');
    let finish: ((bytes: Uint8Array<ArrayBuffer>) => void) | undefined;
    h.runtimeSession.export.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const create = vi.spyOn(URL, 'createObjectURL');
    const pending = h.component.download();
    expect(h.component.exporting()).toBe(true);
    await h.component.download();
    expect(h.runtimeSession.export).toHaveBeenCalledOnce();
    h.component.dismiss();
    finish?.(new Uint8Array([83]));
    await pending;
    expect(create).not.toHaveBeenCalled();
    expect(h.component.downloadMessage()).toBeUndefined();
    expect(h.component.exporting()).toBe(false);
  });

  it('shows an actionable provider export error and allows retry', async () => {
    const h = await setup('chinook');
    h.runtimeSession.export.mockRejectedValueOnce({
      code: 'sqlite_export_busy',
    });
    await h.component.download();
    expect(h.component.downloadError()).toContain(
      'Finish the current edit or query',
    );
    expect(h.component.exporting()).toBe(false);
  });

  it('copies verified commands with accessible success or fallback feedback', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const h = await setup();
    h.component.local.set(true);
    h.component.filePath.set('/tmp/edited.sqlite');
    await h.component.copyCommands();
    await h.fixture.whenStable();
    expect(writeText).toHaveBeenCalledWith(h.component.commands());
    expect(
      h.fixture.nativeElement.querySelector('[role=status]').textContent,
    ).toBe('Commands copied.');
    writeText.mockRejectedValueOnce(new Error('denied'));
    await h.component.copyCommands();
    expect(h.component.clipboardMessage()).toContain(
      'Select the commands above',
    );
  });
});
