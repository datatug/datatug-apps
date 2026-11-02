import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IProjectRef } from '../../../../core/project-context';
import { QueriesUiService } from '../../../../queries/queries-ui.service';
import { INTRO_VIDEO_EN, INTRO_VIDEO_RU } from '../../../home/intro-video';
import { ProjectIntroPanelComponent } from './project-intro-panel.component';
import {
  PROJECT_INTRO_PANEL_STORAGE_KEY,
  ProjectIntroPanelStateService,
} from './project-intro-panel-state.service';
import {
  PROJECT_INTRO_VIDEOS,
  ProjectIntroVideosConfig,
  introVideoFromSet,
  provideProjectIntroVideos,
} from './project-intro-videos';

const spaceRef: IProjectRef = {
  storeId: 'firestore',
  spaceID: 'space_1',
  projectId: 'project_1',
};
const films: ProjectIntroVideosConfig = {
  overview: {
    en: { ...INTRO_VIDEO_EN, id: 'overviewEN1' },
    ru: { ...INTRO_VIDEO_RU, id: 'overviewRU1' },
  },
};

describe('ProjectIntroPanelComponent', () => {
  let fixture: ComponentFixture<ProjectIntroPanelComponent>;
  const openNewQuery = vi.fn();

  const root = () => fixture.nativeElement as HTMLElement;
  const q = (testId: string) =>
    root().querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const stageLink = (id: string) =>
    root().querySelector<HTMLAnchorElement>(`li[data-stage="${id}"] a`);

  const setup = (config: ProjectIntroVideosConfig = films) => {
    TestBed.configureTestingModule({
      imports: [ProjectIntroPanelComponent],
      providers: [
        provideRouter([]),
        provideProjectIntroVideos(config),
        { provide: QueriesUiService, useValue: { openNewQuery } },
      ],
    });
  };

  const create = async (...args: [IProjectRef | undefined] | []) => {
    const ref = args.length ? args[0] : spaceRef;
    fixture = TestBed.createComponent(ProjectIntroPanelComponent);
    fixture.componentRef.setInput('projectRef', ref);
    fixture.detectChanges();
    await fixture.whenStable();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('renders the film as a local poster with its size and no YouTube request before a click, plus stages 2-8', async () => {
    setup();
    await create();
    const panel = q('project-intro-panel');
    expect(panel).not.toBeNull();
    expect(
      panel?.querySelector('ion-item-divider')?.getAttribute('color'),
    ).toBe('light');
    expect(panel?.querySelector('ion-card ion-card')).toBeNull();
    const img = root().querySelector('img');
    expect(img?.getAttribute('src')).toBe(INTRO_VIDEO_EN.poster);
    expect(img?.getAttribute('width')).toBe(String(INTRO_VIDEO_EN.posterWidth));
    expect(img?.getAttribute('height')).toBe(
      String(INTRO_VIDEO_EN.posterHeight),
    );
    expect(root().querySelector('iframe')).toBeNull();
    expect(root().innerHTML).not.toContain('youtube-nocookie');
    expect(
      Array.from(root().querySelectorAll('li[data-stage]')).map((li) =>
        li.getAttribute('data-stage'),
      ),
    ).toEqual([
      'add-database',
      'browse',
      'new-query',
      'boards',
      'chat',
      'cli',
      'share',
    ]);
    expect(stageLink('add-database')?.getAttribute('href')).toBe(
      '/space/space_1/store/firestore/project/project_1/overview#tab=databases',
    );
    expect(stageLink('boards')?.getAttribute('href')).toBe(
      '/space/space_1/store/firestore/project/project_1/boards',
    );
    expect(stageLink('chat')?.getAttribute('href')).toBe(
      '/space/space_1/store/firestore/project/project_1/chat',
    );
    expect(stageLink('share')?.getAttribute('href')).toBe(
      '/space/space_1/store/firestore/project/project_1/share',
    );
    // The CLI stage is the shared CLI pointer (REQ cli-pointer), with no follow-up film unless one is configured.
    const cli = root().querySelector('li[data-stage="cli"]');
    expect(cli?.querySelector('sneat-datatug-cli-pointer')).not.toBeNull();
    expect(
      cli
        ?.querySelector('[data-testid=cli-pointer-docs]')
        ?.getAttribute('href'),
    ).toBe('https://datatug.io/apps/cli/');
    expect(cli?.querySelectorAll('code').length).toBe(3);
    expect(
      cli?.querySelector('[data-testid=cli-pointer-follow-up]'),
    ).toBeNull();
  });

  it('shows the configured follow-up CLI film in the pointer, loading nothing before the click', async () => {
    setup({
      ...films,
      cliFollowUp: { en: { ...INTRO_VIDEO_EN, id: 'cliFollowEN' } },
    });
    await create();
    const cli = root().querySelector('li[data-stage="cli"]');
    const next = cli?.querySelector<HTMLElement>(
      '[data-testid=cli-pointer-follow-up]',
    );
    expect(next?.textContent).toContain(
      'Next: use the web UI with the CLI server',
    );
    expect(root().querySelector('iframe')).toBeNull();
    expect(root().innerHTML).not.toContain('youtube-nocookie');
    next?.click();
    await fixture.whenStable();
    expect(root().querySelector('iframe')?.getAttribute('src')).toBe(
      'https://www.youtube-nocookie.com/embed/cliFollowEN?autoplay=1',
    );
  });

  it('collapses by itself once the project has a database, until the person expands it', async () => {
    setup();
    await create();
    expect(q('project-intro-stages')).not.toBeNull();
    fixture.componentRef.setInput('firstConnectionId', 'chinook-sqlite');
    await fixture.whenStable();
    expect(q('project-intro-panel')).not.toBeNull();
    expect(q('project-intro-stages')).toBeNull();
    expect(localStorage.getItem(PROJECT_INTRO_PANEL_STORAGE_KEY)).toBeNull();

    q('project-intro-expand')?.click();
    await fixture.whenStable();
    expect(q('project-intro-stages')).not.toBeNull();
    expect(localStorage.getItem(PROJECT_INTRO_PANEL_STORAGE_KEY)).toBe(
      'expanded',
    );
  });

  it('stays collapsed until the page has read the databases', async () => {
    setup();
    await create();
    fixture.componentRef.setInput('databasesPending', true);
    await fixture.whenStable();
    expect(q('project-intro-stages')).toBeNull();
    fixture.componentRef.setInput('databasesPending', false);
    await fixture.whenStable();
    expect(q('project-intro-stages')).not.toBeNull();
  });

  it('takes the first database as an input, making no catalog read, and opens New query', async () => {
    setup();
    await create();
    TestBed.inject(ProjectIntroPanelStateService).set('expanded');
    expect(stageLink('browse')?.getAttribute('href')).toContain(
      '#tab=databases',
    );
    fixture.componentRef.setInput('firstConnectionId', 'chinook-sqlite');
    await fixture.whenStable();
    expect(stageLink('browse')?.getAttribute('href')).toBe(
      '/space/space_1/store/firestore/project/project_1/browser-db/chinook-sqlite',
    );
    // The connection id is one path segment (array form, like the Databases tab's Browse link): an id that
    // would split into several falls back to the Databases tab instead of a broken address.
    fixture.componentRef.setInput('firstConnectionId', 'my db/1');
    await fixture.whenStable();
    expect(stageLink('browse')?.getAttribute('href')).toContain(
      '#tab=databases',
    );

    stageLink('new-query')?.click();
    expect(openNewQuery).toHaveBeenCalledWith(spaceRef);
  });

  it('collapses to a one-line bar, hides, and remembers the state on the device', async () => {
    setup();
    await create();
    q('project-intro-collapse')?.click();
    await fixture.whenStable();
    expect(q('project-intro-panel')).not.toBeNull();
    expect(q('project-intro-stages')).toBeNull();
    expect(root().querySelector('img')).toBeNull();
    expect(localStorage.getItem(PROJECT_INTRO_PANEL_STORAGE_KEY)).toBe(
      'collapsed',
    );

    q('project-intro-expand')?.click();
    await fixture.whenStable();
    expect(q('project-intro-stages')).not.toBeNull();

    q('project-intro-hide')?.click();
    await fixture.whenStable();
    expect(q('project-intro-panel')).toBeNull();
    expect(localStorage.getItem(PROJECT_INTRO_PANEL_STORAGE_KEY)).toBe(
      'hidden',
    );

    TestBed.inject(ProjectIntroPanelStateService).set('expanded');
    await fixture.whenStable();
    expect(q('project-intro-stages')).not.toBeNull();
  });

  it('is absent, with no request, when no film is configured', async () => {
    setup({});
    await create();
    expect(q('project-intro-panel')).toBeNull();
  });

  it('is absent for GitHub, agent and personal projects', async () => {
    setup();
    for (const ref of [
      { storeId: 'github.com', projectId: 'owner/repo' },
      { storeId: 'http-localhost:8989', projectId: 'p' },
      { storeId: 'firestore', projectId: 'personal' },
      undefined,
    ] as (IProjectRef | undefined)[]) {
      await create(ref);
      expect(q('project-intro-panel')).toBeNull();
    }
  });
});

describe('ProjectIntroPanelStateService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('starts Expanded, and reads a stored state', () => {
    expect(TestBed.inject(ProjectIntroPanelStateService).state()).toBe(
      'expanded',
    );
    TestBed.resetTestingModule();
    localStorage.setItem(PROJECT_INTRO_PANEL_STORAGE_KEY, 'collapsed');
    expect(TestBed.inject(ProjectIntroPanelStateService).state()).toBe(
      'collapsed',
    );
    TestBed.resetTestingModule();
    localStorage.setItem(PROJECT_INTRO_PANEL_STORAGE_KEY, 'garbage');
    expect(TestBed.inject(ProjectIntroPanelStateService).state()).toBe(
      'expanded',
    );
  });

  it('renders Expanded and keeps working when storage is blocked', () => {
    localStorage.setItem(PROJECT_INTRO_PANEL_STORAGE_KEY, 'hidden');
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    try {
      const service = TestBed.inject(ProjectIntroPanelStateService);
      expect(service.state()).toBe('expanded');
      expect(() => service.set('hidden')).not.toThrow();
      expect(service.state()).toBe('hidden');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('project intro films', () => {
  it('picks the RU film for Russian and EN otherwise, falling back to EN', () => {
    const set = films.overview;
    if (!set) throw new Error('films.overview is set above');
    expect(introVideoFromSet(set, 'ru-RU').id).toBe('overviewRU1');
    expect(introVideoFromSet(set, 'ru').id).toBe('overviewRU1');
    expect(introVideoFromSet(set, 'en-GB').id).toBe('overviewEN1');
    expect(introVideoFromSet(set, undefined).id).toBe('overviewEN1');
    expect(introVideoFromSet({ en: set.en }, 'ru').id).toBe('overviewEN1');
  });

  it('treats an empty or malformed id as not configured, and defaults to no films', () => {
    TestBed.resetTestingModule();
    expect(TestBed.inject(PROJECT_INTRO_VIDEOS)).toEqual({});
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideProjectIntroVideos({
          overview: { en: { ...INTRO_VIDEO_EN, id: '' } },
          cliFollowUp: { en: { ...INTRO_VIDEO_EN, id: 'bad id' } },
        }),
      ],
    });
    expect(TestBed.inject(PROJECT_INTRO_VIDEOS)).toEqual({
      overview: undefined,
      cliFollowUp: undefined,
    });
  });
});

describe('ProjectIntroPanelComponent in Russian', () => {
  it('plays the RU film when the UI language is Russian', async () => {
    const languages = vi
      .spyOn(globalThis.navigator, 'languages', 'get')
      .mockReturnValue(['ru-RU']);
    try {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [ProjectIntroPanelComponent],
        providers: [
          provideRouter([]),
          provideProjectIntroVideos(films),
          { provide: QueriesUiService, useValue: { openNewQuery: vi.fn() } },
        ],
      });
      localStorage.clear();
      const fixture = TestBed.createComponent(ProjectIntroPanelComponent);
      fixture.componentRef.setInput('projectRef', spaceRef);
      fixture.detectChanges();
      await fixture.whenStable();
      const link = (fixture.nativeElement as HTMLElement).querySelector(
        'a.video-thumb',
      );
      expect(link?.getAttribute('href')).toBe('https://youtu.be/overviewRU1');
      expect(link?.getAttribute('lang')).toBe('ru');
    } finally {
      languages.mockRestore();
    }
  });
});
