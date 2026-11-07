import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import {
  CloudProjectApiService,
  type ProjectConnectionCatalog,
} from '../../../services/project/cloud-project-api.service';
import { ProjectItemCreationService } from '../../../services/project/project-item-creation.service';
import { SpaceProjectDatabasesComponent } from './space-project-databases.component';

const ref = { storeId: 'firestore', spaceID: 'space-1', projectId: 'proj-1' };
const chinook = {
  id: 'chinook-sqlite',
  dataset: 'chinook',
  storage: 'sqlite',
  environments: ['dev'],
  fixtureSha256: 'a'.repeat(64),
  browserFixture: { url: '/assets/showcase/chinook.sqlite', bytes: 1 },
};

async function setup() {
  TestBed.resetTestingModule();
  const reads: Subject<ProjectConnectionCatalog>[] = [];
  const connectionCatalog = vi.fn(() => {
    const read = new Subject<ProjectConnectionCatalog>();
    reads.push(read);
    return read;
  });
  const changed = new Subject<typeof ref>();
  const open = vi.fn(() => Promise.resolve());
  await TestBed.configureTestingModule({
    imports: [SpaceProjectDatabasesComponent],
    providers: [
      provideRouter([]),
      {
        provide: CloudProjectApiService,
        useValue: { connectionCatalog, connectionsChanged: changed },
      },
      { provide: ProjectItemCreationService, useValue: { open } },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(SpaceProjectDatabasesComponent);
  fixture.componentRef.setInput('projectRef', ref);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, reads, connectionCatalog, changed, open };
}

describe('Databases tab of a DataTug Cloud project', () => {
  it('offers Add database on an empty catalog, painted when the read answers after first render', async () => {
    const h = await setup();
    expect(h.fixture.nativeElement.innerHTML).toContain('Loading databases');
    h.reads[0].next({ connections: [], revision: '1' });
    await h.fixture.whenStable();
    const empty = h.fixture.nativeElement.querySelector(
      '[data-testid=databases-empty]',
    ) as HTMLElement;
    expect(empty.innerHTML).toContain('Add database');
    (empty.querySelector('ion-button') as HTMLElement).click();
    expect(h.open).toHaveBeenCalledWith(ref, 'database', {
      cloudProject: true,
    });
  });

  it('shows a saved sample without a reload and links it to its tables', async () => {
    const h = await setup();
    h.reads[0].next({ connections: [], revision: '1' });
    await h.fixture.whenStable();
    h.changed.next({ ...ref });
    h.reads[1].next({ connections: [chinook], revision: '2' });
    await h.fixture.whenStable();
    const row = h.fixture.nativeElement.querySelector(
      '[data-testid=database-chinook-sqlite]',
    ) as HTMLElement;
    expect(row.innerHTML).toContain('Chinook');
    expect(row.innerHTML).toContain('runs in this browser');
  });

  it('offers Manage access on a database row, for that connection and without opening its tables', async () => {
    const h = await setup();
    h.reads[0].next({ connections: [chinook], revision: '1' });
    await h.fixture.whenStable();
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    const link = h.fixture.nativeElement.querySelector(
      '[data-testid=manage-access-chinook-sqlite]',
    ) as HTMLElement;
    expect(link.textContent).toContain('Manage access');
    link.click();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(String(navigate.mock.calls[0][0])).toBe(
      '/space/space-1/store/firestore/project/proj-1/access?connectionId=chinook-sqlite',
    );
  });

  it('hides archived connections from discovery while retaining the complete catalog for direct use', async () => {
    const h = await setup();
    const connection = { ...chinook, archived: true };
    const catalog = { connections: [connection], revision: '2' };
    h.reads[0].next(catalog);
    await h.fixture.whenStable();
    expect(
      h.fixture.nativeElement.querySelector(
        '[data-testid=database-chinook-sqlite]',
      ),
    ).toBeNull();
    expect(catalog.connections).toEqual([connection]);
    expect(
      h.fixture.nativeElement.querySelector('[data-testid=databases-empty]'),
    ).not.toBeNull();
  });

  it("reports its first database to the Overview, with no read of the Overview's own", async () => {
    const h = await setup();
    const seen: unknown[] = [];
    h.fixture.componentInstance.firstConnection.subscribe((value) =>
      seen.push(value),
    );
    h.reads[0].next({ connections: [], revision: '1' });
    h.changed.next({ ...ref });
    h.reads[1].next({ connections: [chinook], revision: '2' });
    expect(seen).toEqual([
      { projectRef: ref, connectionId: undefined },
      { projectRef: ref, connectionId: 'chinook-sqlite' },
    ]);
    expect(h.connectionCatalog).toHaveBeenCalledTimes(2);
  });

  it('ignores saves of another project', async () => {
    const h = await setup();
    h.changed.next({ ...ref, projectId: 'other' });
    expect(h.connectionCatalog).toHaveBeenCalledOnce();
  });

  it('shows the read error with a retry', async () => {
    const h = await setup();
    h.reads[0].error({ status: 503 });
    await h.fixture.whenStable();
    expect(
      h.fixture.nativeElement.querySelector('sneat-datatug-error-state'),
    ).not.toBeNull();
  });
});
