import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { SneatAuthStateService } from '@sneat/auth-core';
import { WorkApiService } from './work-api.service';
import { WorkArtifactLinksComponent } from './work-artifact-links.component';
import { workDetailFixture } from './work.spec-helper';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import type { IProjectContext } from '../nav/nav-models';

const spaceRef = { storeId: 'firestore', spaceID: 'space', projectId: 'project' };
/** The current project of the page: a Detective/Shipping project (its summary lacks dedicatedSpace) by default. */
const detectiveProject: IProjectContext = {
  ref: spaceRef,
  summary: { id: 'project', title: 'P', access: 'private' },
};
function navProvider(project = new BehaviorSubject<IProjectContext | undefined>(detectiveProject)) {
  return { provide: DatatugNavContextService, useValue: { currentProject: project } };
}

describe('WorkArtifactLinksComponent', () => {
  it('loads exact folder identity and clears authorized titles synchronously when identity changes', async () => {
    const auth = new BehaviorSubject({ user: { uid: 'lead' } });
    const api = {
      artifactLinks: vi
        .fn()
        .mockResolvedValue({ items: [workDetailFixture().item], links: [] }),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        { provide: WorkApiService, useValue: api },
        navProvider(),
      ],
    });
    const f = TestBed.createComponent(WorkArtifactLinksComponent);
    f.componentRef.setInput('project', {
      storeId: 'firestore',
      spaceID: 'space',
      projectId: 'project',
    });
    f.componentRef.setInput('kind', 'query');
    f.componentRef.setInput('identifier', 'shipping/order-receipt');
    f.detectChanges();
    await f.whenStable();
    expect(api.artifactLinks).toHaveBeenCalledWith(
      { spaceID: 'space', projectID: 'project' },
      'query',
      'order-receipt',
      'shipping',
      expect.any(AbortSignal),
      '',
    );
    expect(f.componentInstance.items()).toHaveLength(1);
    auth.next({ user: { uid: '' } });
    expect(f.componentInstance.items()).toEqual([]);
  });
  it('does not request hosted references for local artefacts', async () => {
    const api = { artifactLinks: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: new BehaviorSubject({ user: { uid: 'lead' } }),
          },
        },
        { provide: WorkApiService, useValue: api },
        navProvider(),
      ],
    });
    const f = TestBed.createComponent(WorkArtifactLinksComponent);
    f.componentRef.setInput('project', {
      storeId: 'localhost:8989',
      projectId: 'northwind',
    });
    f.componentRef.setInput('kind', 'check');
    f.componentRef.setInput('identifier', 'check1');
    f.detectChanges();
    await f.whenStable();
    expect(api.artifactLinks).not.toHaveBeenCalled();
  });
  it('requires an exact Watch environment and clears old titles when it changes', async () => {
    const api = {
      artifactLinks: vi
        .fn()
        .mockResolvedValue({ items: [workDetailFixture().item], links: [] }),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: new BehaviorSubject({ user: { uid: 'lead' } }),
          },
        },
        { provide: WorkApiService, useValue: api },
        navProvider(),
      ],
    });
    const f = TestBed.createComponent(WorkArtifactLinksComponent);
    f.componentRef.setInput('project', {
      storeId: 'firestore',
      spaceID: 'space',
      projectId: 'project',
    });
    f.componentRef.setInput('kind', 'watch');
    f.componentRef.setInput('identifier', 'watch1');
    f.detectChanges();
    await f.whenStable();
    expect(api.artifactLinks).not.toHaveBeenCalled();
    f.componentRef.setInput('environment', 'uat');
    f.detectChanges();
    await f.whenStable();
    expect(api.artifactLinks).toHaveBeenLastCalledWith(
      { spaceID: 'space', projectID: 'project' },
      'watch',
      'watch1',
      '',
      expect.any(AbortSignal),
      'uat',
    );
    f.componentRef.setInput('environment', 'prod');
    f.detectChanges();
    expect(f.componentInstance.items()).toEqual([]);
    await f.whenStable();
    expect(api.artifactLinks).toHaveBeenLastCalledWith(
      { spaceID: 'space', projectID: 'project' },
      'watch',
      'watch1',
      '',
      expect.any(AbortSignal),
      'prod',
    );
  });
  it('reads no Work for a DataTug Cloud project, nor before the summary says which kind it is', async () => {
    const api = {
      artifactLinks: vi
        .fn()
        .mockResolvedValue({ items: [workDetailFixture().item], links: [] }),
    };
    const current = new BehaviorSubject<IProjectContext | undefined>({
      ref: spaceRef,
    });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: new BehaviorSubject({ user: { uid: 'lead' } }),
          },
        },
        { provide: WorkApiService, useValue: api },
        navProvider(current),
      ],
    });
    const f = TestBed.createComponent(WorkArtifactLinksComponent);
    f.componentRef.setInput('project', spaceRef);
    f.componentRef.setInput('kind', 'query');
    f.componentRef.setInput('identifier', 'q1');
    f.detectChanges();
    await f.whenStable();
    // Summary pending.
    expect(api.artifactLinks).not.toHaveBeenCalled();
    current.next({
      ref: spaceRef,
      summary: { id: 'project', title: 'P', access: 'private', dedicatedSpace: true },
    });
    await f.whenStable();
    expect(api.artifactLinks).not.toHaveBeenCalled();
    expect(f.nativeElement.querySelector('ion-card')).toBeNull();
    // A Detective/Shipping project of the same Space reads its Work.
    current.next(detectiveProject);
    await f.whenStable();
    await vi.waitFor(() => expect(api.artifactLinks).toHaveBeenCalledTimes(1));
  });
});
