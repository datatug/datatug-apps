import { Component, Injectable } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  Router,
  provideRouter,
  type Routes,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { githubProjectMatcher } from '../routes/github-project-routes';
import { GITHUB_FETCH } from '../services/repo/github/github-project-reader.service';
import { WalkthroughStoryEntryComponent } from './walkthrough-story-entry.component';
import { walkthroughStoryEntryRoutes } from './walkthrough-story-entry.routes';
import {
  WalkthroughStoryEntryService,
  type WalkthroughStoryEntryQuery,
} from './walkthrough-story-entry.service';
import {
  CHAPTER_ID,
  COMMIT,
  EXPLORE_CHAPTER_URL,
  FOLDER,
  GUIDED_CHAPTER_URL,
  SEEDED_REGISTRY,
  STORY_ID,
  STORY_REVISION,
  WALKTHROUGH_ID,
  declarationResponse,
  deferred,
  metadataResponse,
  storyRegistryBytes,
  storyTransport,
  type StoryTransport,
} from './walkthrough-story-entry.spec-helper';

@Component({
  selector: 'sneat-test-canonical-chapter',
  template: '<p>Canonical chapter</p>',
})
class CanonicalChapterStub {}

@Component({
  selector: 'sneat-test-other-page',
  template: '<p>Other page</p>',
})
class OtherPageStub {}

const ROUTES: Routes = [
  ...walkthroughStoryEntryRoutes,
  {
    matcher: githubProjectMatcher,
    children: [
      {
        path: 'walkthrough/:walkthroughId/:chapterId',
        component: CanonicalChapterStub,
      },
    ],
  },
  { path: 'other', component: OtherPageStub },
];

let testRegistry: readonly Uint8Array[] = SEEDED_REGISTRY;

/** The real service, with only the bundled registry narrowed to this test's entries. */
@Injectable()
class SeededStoryEntryService extends WalkthroughStoryEntryService {
  protected override registryEntries(): readonly Uint8Array[] {
    return testRegistry;
  }
}

function aliasUrl(
  storyId = STORY_ID,
  revision = STORY_REVISION,
  chapterId = CHAPTER_ID,
  query = '',
): string {
  return `/stories/${storyId}/v/${revision}/cases/${chapterId}${query}`;
}

function configure(transport: StoryTransport): void {
  TestBed.configureTestingModule({
    providers: [
      provideRouter(ROUTES),
      { provide: GITHUB_FETCH, useValue: transport.fetch },
      { provide: WalkthroughStoryEntryService, useClass: SeededStoryEntryService },
    ],
  });
}

function pageOf(
  harness: RouterTestingHarness,
): WalkthroughStoryEntryComponent {
  const debug = harness.fixture.debugElement.query(
    By.directive(WalkthroughStoryEntryComponent),
  );
  if (debug === null) throw new Error('story entry page is not rendered');
  return debug.componentInstance as WalkthroughStoryEntryComponent;
}

function routerOf(): Router {
  return TestBed.inject(Router);
}

async function open(
  transport: StoryTransport,
  url: string,
): Promise<{
  readonly harness: RouterTestingHarness;
  readonly page: WalkthroughStoryEntryComponent;
}> {
  configure(transport);
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  return { harness, page: pageOf(harness) };
}

async function waitForUnavailable(
  harness: RouterTestingHarness,
  page: WalkthroughStoryEntryComponent,
): Promise<void> {
  await vi.waitFor(() => {
    harness.detectChanges();
    expect(page.view().kind).toBe('unavailable');
  });
}

beforeEach(() => {
  testRegistry = SEEDED_REGISTRY;
});

describe('WalkthroughStoryEntryComponent', () => {
  it('navigates one exact alias to its canonical native chapter address in Guided by default', async () => {
    const transport = storyTransport();
    const { harness } = await open(transport, aliasUrl());

    await vi.waitFor(() => {
      harness.detectChanges();
      expect(routerOf().url).toBe(GUIDED_CHAPTER_URL);
    });

    const canonical = harness.fixture.debugElement.query(
      By.directive(CanonicalChapterStub),
    );
    expect(canonical).not.toBeNull();
    expect(transport.requests.map((request) => request.url)).toHaveLength(2);
  });

  it('shows the honest unavailable state for a story revision it does not contain', async () => {
    const transport = storyTransport();
    const { harness, page } = await open(
      transport,
      aliasUrl(STORY_ID, '2', CHAPTER_ID),
    );

    await waitForUnavailable(harness, page);
    expect(routerOf().url).toBe(aliasUrl(STORY_ID, '2', CHAPTER_ID));
    expect(transport.requests).toEqual([]);
    expect(harness.fixture.nativeElement.textContent).toContain(
      'This address does not name a published story revision',
    );
  });

  it('ignores every alias query value and opens Guided for an unknown mode', async () => {
    const transport = storyTransport();
    const { harness } = await open(
      transport,
      aliasUrl(
        STORY_ID,
        STORY_REVISION,
        CHAPTER_ID,
        '?mode=test&sql=select+1&ref=other&chapter=other&revision=9',
      ),
    );

    await vi.waitFor(() => {
      harness.detectChanges();
      expect(routerOf().url).toBe(GUIDED_CHAPTER_URL);
    });
    expect(routerOf().url).not.toContain('mode=test');
    expect(routerOf().url).not.toContain('sql=');
    expect(routerOf().url).not.toContain('ref=other');
  });

  it('carries only a documented guided initial mode', async () => {
    const transport = storyTransport();
    const { harness } = await open(
      transport,
      aliasUrl(STORY_ID, STORY_REVISION, CHAPTER_ID, '?mode=guided'),
    );

    await vi.waitFor(() => {
      harness.detectChanges();
      expect(routerOf().url).toBe(GUIDED_CHAPTER_URL);
    });
  });

  it('keeps an explicit explore initial mode', async () => {
    const transport = storyTransport();
    const { harness } = await open(
      transport,
      aliasUrl(STORY_ID, STORY_REVISION, CHAPTER_ID, '?mode=explore'),
    );

    await vi.waitFor(() => {
      harness.detectChanges();
      expect(routerOf().url).toBe(EXPLORE_CHAPTER_URL);
    });
  });

  it('blocks a late answer for the previous parameters after a rapid parameter change', async () => {
    const storyA = storyRegistryBytes({
      storyId: 'story-a',
      projectUrl: `/project/github.com/org-a/repo-a/${FOLDER}?ref=${COMMIT}`,
    });
    const storyB = storyRegistryBytes({
      storyId: 'story-b',
      projectUrl: `/project/github.com/org-b/repo-b/${FOLDER}?ref=${COMMIT}`,
    });
    testRegistry = Object.freeze([storyA, storyB]);

    const metadataA = deferred<Response>();
    const metadataB = deferred<Response>();
    const transport = storyTransport({
      metadata: (url) =>
        url.includes('/org-a/') ? metadataA.promise : metadataB.promise,
      declaration: () => declarationResponse(),
    });
    const { harness } = await open(transport, aliasUrl('story-a'));

    await vi.waitFor(() => {
      expect(
        transport.requests.some((request) => request.url.includes('/org-a/')),
      ).toBe(true);
    });
    await harness.navigateByUrl(aliasUrl('story-b'));
    await vi.waitFor(() => {
      expect(
        transport.requests.some((request) => request.url.includes('/org-b/')),
      ).toBe(true);
    });

    metadataA.resolve(metadataResponse({ name: 'repo-a', owner: { login: 'org-a' } }));
    await Promise.resolve();
    harness.detectChanges();
    expect(routerOf().url).toBe(aliasUrl('story-b'));

    metadataB.resolve(metadataResponse({ name: 'repo-b', owner: { login: 'org-b' } }));
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(routerOf().url).toBe(
        `/project/github.com/org-b/repo-b/${FOLDER}/-/walkthrough/${WALKTHROUGH_ID}/${CHAPTER_ID}?ref=${COMMIT}&mode=guided`,
      );
    });
  });

  it('does not navigate from an answer that arrives after the page leaves', async () => {
    const metadata = deferred<Response>();
    const transport = storyTransport({ metadata: () => metadata.promise });
    const { harness, page } = await open(transport, aliasUrl());

    await vi.waitFor(() => {
      expect(transport.requests).toHaveLength(1);
    });
    page.ionViewWillLeave();
    metadata.resolve(metadataResponse());
    await Promise.resolve();
    harness.detectChanges();

    expect(routerOf().url).toBe(aliasUrl());
  });

  it('does not navigate from an answer that arrives after destruction', async () => {
    const metadata = deferred<Response>();
    const transport = storyTransport({ metadata: () => metadata.promise });
    const { harness } = await open(transport, aliasUrl());

    await vi.waitFor(() => {
      expect(transport.requests).toHaveLength(1);
    });
    await harness.navigateByUrl('/other');
    metadata.resolve(metadataResponse());
    await Promise.resolve();
    harness.detectChanges();

    expect(routerOf().url).toBe('/other');
  });

  it('keeps a narrowed empty registry honestly unavailable', async () => {
    testRegistry = Object.freeze([]);
    const transport = storyTransport();
    const { harness, page } = await open(transport, aliasUrl());

    await waitForUnavailable(harness, page);
    expect(transport.requests).toEqual([]);
    expect(routerOf().url).toBe(aliasUrl());
  });
});

// Keep the imported query type part of the compile-time contract of this spec:
// the component passes exactly this shape to the service.
const _queryContract: WalkthroughStoryEntryQuery = {
  storyId: STORY_ID,
  revision: STORY_REVISION,
  chapterId: CHAPTER_ID,
};
void _queryContract;
