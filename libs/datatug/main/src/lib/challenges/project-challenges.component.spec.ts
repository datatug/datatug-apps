import { TestBed } from '@angular/core/testing';
import type { ComponentFixture } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { ProjectChallengesComponent } from './project-challenges.component';
import {
  ChallengeCatalogService,
  type ChallengeCatalogEntry,
} from './challenge-catalog.service';
import {
  parseWalkthroughStoryRegistryEntries,
  walkthroughStoryProjectTarget,
} from '../walkthroughs/walkthrough-story-entry';
import { WALKTHROUGH_STORY_REGISTRY_ENTRIES } from '../walkthroughs/walkthrough-story-registry';

type CatalogResult = {
  entries: readonly ChallengeCatalogEntry[];
  error?: string;
};

const REGISTRY = parseWalkthroughStoryRegistryEntries(
  WALKTHROUGH_STORY_REGISTRY_ENTRIES,
).entries[0];
const REGISTRY_TARGET =
  REGISTRY === undefined ? undefined : walkthroughStoryProjectTarget(REGISTRY);
const DEMO_PROJECT = 'datatug-demo-project@datatug@demo-project-1';

async function mount(
  list: ReturnType<typeof vi.fn>,
): Promise<ComponentFixture<ProjectChallengesComponent>> {
  await TestBed.configureTestingModule({
    imports: [ProjectChallengesComponent],
    providers: [{ provide: ChallengeCatalogService, useValue: { list } }],
  }).compileComponents();
  return TestBed.createComponent(ProjectChallengesComponent);
}

function recordedLink(
  fixture: ComponentFixture<ProjectChallengesComponent>,
): HTMLAnchorElement | null {
  return fixture.nativeElement.querySelector(
    '[data-testid="recorded-investigation-link"]',
  );
}

afterEach(() => TestBed.resetTestingModule());

it('renders the current project challenges and ignores an obsolete response', async () => {
  const first = new Subject<CatalogResult>();
  const second = new Subject<CatalogResult>();
  const list = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
  const fixture = await mount(list);
  fixture.componentRef.setInput('projectRef', {
    storeId: 'github.com',
    projectId: 'first',
  });
  fixture.detectChanges();
  fixture.componentRef.setInput('projectRef', {
    storeId: 'github.com',
    projectId: 'second',
  });
  fixture.detectChanges();
  first.next({ entries: [], error: 'old error' });
  second.next({
    entries: [
      {
        challengeId: 'current',
        revision: 1,
        commit: 'a'.repeat(40),
        href: '/challenge/current',
      },
    ],
  });
  await fixture.whenStable();
  expect(fixture.nativeElement.textContent).toContain('current');
  expect(fixture.nativeElement.textContent).not.toContain('old error');
  fixture.destroy();
});

it('shows the registered recorded investigation before the standalone catalog settles', async () => {
  const pending = new Subject<CatalogResult>();
  const fixture = await mount(vi.fn().mockReturnValue(pending));
  fixture.componentRef.setInput('projectRef', {
    storeId: 'github.com',
    projectId: DEMO_PROJECT,
  });
  fixture.detectChanges();
  await fixture.whenStable();

  const card: HTMLElement = fixture.nativeElement.querySelector(
    '[data-testid="project-challenges"]',
  );
  expect(card.firstElementChild?.tagName.toLowerCase()).toBe(
    'ion-item-divider',
  );
  const link = recordedLink(fixture);
  expect(link).not.toBeNull();
  expect(link?.textContent).toContain('Phantom Orders · revision 1');
  expect(
    fixture.nativeElement.querySelector(
      '[data-testid="recorded-investigation-kind"]',
    )?.textContent,
  ).toContain('Recorded investigation');
  if (REGISTRY === undefined || REGISTRY_TARGET?.ok !== true) {
    throw new Error('The bundled story registry fixture is unavailable');
  }
  expect(link?.getAttribute('href')).toBe(
    `/project/github.com/datatug/datatug-demo-project/demo-project-1/-/walkthrough/${REGISTRY.walkthroughId}?ref=${REGISTRY_TARGET.commit}&mode=guided`,
  );

  pending.next({ entries: [] });
  await fixture.whenStable();
  expect(recordedLink(fixture)).not.toBeNull();
  expect(
    fixture.nativeElement.querySelector(
      '[data-testid="standalone-challenges-empty"]',
    ),
  ).not.toBeNull();
});

it.each<[string, CatalogResult]>([
  ['an empty standalone catalog', { entries: [] }],
  [
    'a failed standalone catalog',
    { entries: [], error: 'Standalone challenge catalog unavailable' },
  ],
])('keeps the recorded investigation visible for %s', async (_case, result) => {
  const pending = new Subject<CatalogResult>();
  const fixture = await mount(vi.fn().mockReturnValue(pending));
  fixture.componentRef.setInput('projectRef', {
    storeId: 'github.com',
    projectId: DEMO_PROJECT,
  });
  fixture.detectChanges();
  pending.next(result);
  await fixture.whenStable();

  expect(recordedLink(fixture)).not.toBeNull();
  if (result.error) {
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="standalone-challenges-error"]',
      ),
    ).not.toBeNull();
  } else {
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="standalone-challenges-empty"]',
      ),
    ).not.toBeNull();
  }
});

it('matches folder identity while keeping the registry pin and never leaks to a new project input', async () => {
  const pending = new Subject<CatalogResult>();
  const fixture = await mount(vi.fn().mockReturnValue(pending));
  fixture.componentRef.setInput('projectRef', {
    storeId: 'github.com',
    projectId: `${DEMO_PROJECT}@${'b'.repeat(40)}`,
  });
  fixture.detectChanges();
  const firstHref = recordedLink(fixture)?.getAttribute('href');
  if (REGISTRY_TARGET?.ok !== true) {
    throw new Error('The bundled story registry fixture is unavailable');
  }
  expect(firstHref).toContain(`ref=${REGISTRY_TARGET.commit}&mode=guided`);
  expect(firstHref).not.toContain('b'.repeat(40));

  fixture.componentRef.setInput('projectRef', {
    storeId: 'github.com',
    projectId: 'datatug-demo-project@datatug@another-folder',
  });
  fixture.detectChanges();
  expect(recordedLink(fixture)).toBeNull();

  fixture.componentRef.setInput('projectRef', {
    storeId: 'http-localhost:8989',
    projectId: DEMO_PROJECT,
  });
  fixture.detectChanges();
  expect(recordedLink(fixture)).toBeNull();
});
