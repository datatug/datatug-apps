import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject } from 'rxjs';
import type { IProjectFull } from '../models/definition/project';
import { ProjectService } from '../services/project/project.service';
import { ReconcileSuggestionComponent } from './reconcile-suggestion.component';

const project = (environments: string[]) =>
  ({
    id: 'p',
    title: 'P',
    access: 'private',
    dbDrivers: [
      {
        id: 'sqlite3',
        servers: [
          {
            id: 'local',
            server: { driver: 'sqlite3', host: '' },
            catalogs: [{ id: 'shop', dbModel: 'shop' }],
          },
        ],
      },
    ],
    environments: environments.map((id) => ({
      id,
      title: id,
      dbServers: [{ id: 'l', driver: 'sqlite3', host: '', catalogs: ['shop'] }],
    })),
  }) as unknown as IProjectFull;

async function setup(ref: Record<string, string>) {
  const full = new Subject<IProjectFull>();
  const getFull = vi.fn(() => full.asObservable());
  await TestBed.configureTestingModule({
    imports: [ReconcileSuggestionComponent],
    providers: [
      provideRouter([]),
      { provide: ProjectService, useValue: { getFull } },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(ReconcileSuggestionComponent);
  fixture.componentRef.setInput('projectRef', ref);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, full, getFull, el: fixture.nativeElement as HTMLElement };
}

describe('ReconcileSuggestionComponent', () => {
  beforeEach(() => {
    try {
      localStorage.clear();
    } catch {
      // storage unavailable
    }
  });

  it('suggests Reconcile when two environments share a model', async () => {
    const { fixture, full, el } = await setup({
      storeId: 'localhost:8989',
      projectId: 'p',
    });
    expect(el.querySelector('[data-testid=reconcile-suggestion]')).toBeNull();
    full.next(project(['prod-eu', 'prod-us', 'test']));
    await fixture.whenStable();
    const link = el.querySelector('[data-testid=reconcile-suggestion-link]');
    expect(link?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      '3 databases share the shop model — check that their reference data agrees',
    );
    expect(link?.getAttribute('href')).toContain('/reconcile?family=shop');
  });

  it('stays hidden for one database', async () => {
    const { fixture, full, el } = await setup({
      storeId: 'localhost:8989',
      projectId: 'p',
    });
    full.next(project(['prod']));
    await fixture.whenStable();
    expect(el.querySelector('[data-testid=reconcile-suggestion]')).toBeNull();
  });

  it('never reads a Space or GitHub project', async () => {
    const { getFull } = await setup({
      storeId: 'firestore',
      spaceID: 's',
      projectId: 'p',
    });
    expect(getFull).not.toHaveBeenCalled();
  });

  it('can be hidden', async () => {
    const { fixture, full, el } = await setup({
      storeId: 'localhost:8989',
      projectId: 'p',
    });
    full.next(project(['a', 'b']));
    await fixture.whenStable();
    el.querySelector<HTMLElement>(
      '[data-testid=reconcile-suggestion] ion-button',
    )?.click();
    await fixture.whenStable();
    expect(el.querySelector('[data-testid=reconcile-suggestion]')).toBeNull();
  });
});
