import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { PRODUCT_PROFILE, PRODUCT_PROFILES } from '@datatug/product-profiles';
import { BehaviorSubject, of } from 'rxjs';
import { INTRO_VIDEO_EN } from '../../../pages/home/intro-video';
import { ProjectIntroPanelStateService } from '../../../pages/signed-in/project/intro-panel/project-intro-panel-state.service';
import {
  ProjectIntroVideosConfig,
  provideProjectIntroVideos,
} from '../../../pages/signed-in/project/intro-panel/project-intro-videos';
import { DatatugUserService } from '../../../services/base/datatug-user-service';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';
import { IProjectContext } from '../../../nav/nav-models';
import { ProjectMenuTopComponent } from './project-menu-top.component';

describe('ProjectMenuTopComponent "Show getting started"', () => {
  const space: IProjectContext = {
    ref: { storeId: 'firestore', spaceID: 'space_1', projectId: 'project_1' },
  };

  const create = (config: ProjectIntroVideosConfig) => {
    const currentProject = new BehaviorSubject<IProjectContext | undefined>(
      space,
    );
    TestBed.configureTestingModule({
      imports: [ProjectMenuTopComponent],
      providers: [
        provideProjectIntroVideos(config),
        {
          provide: Router,
          useValue: { url: '/', events: of(), parseUrl: (url: string) => url },
        },
        provideMockErrorLogger(),
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject,
            currentStoreId: of(undefined),
            currentEnv: of(undefined),
            currentFolder: of(undefined),
          },
        },
        { provide: PRODUCT_PROFILE, useValue: PRODUCT_PROFILES.datatug },
        { provide: DatatugNavService, useValue: { goProjPage: vi.fn() } },
        {
          provide: DatatugUserService,
          useValue: {
            datatugUserState: of({ status: undefined, record: null }),
          },
        },
      ],
    }).overrideComponent(ProjectMenuTopComponent, {
      set: { imports: [], template: '', schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    const component = TestBed.createComponent(ProjectMenuTopComponent)
      .componentInstance as unknown as {
      showIntroPanelItem(): boolean;
      showIntroPanel(): void;
    };
    return { component, currentProject };
  };

  beforeEach(() => localStorage.clear());

  it('appears only once the panel is hidden, and brings it back Expanded', () => {
    const { component } = create({ overview: { en: INTRO_VIDEO_EN } });
    const panel = TestBed.inject(ProjectIntroPanelStateService);
    expect(component.showIntroPanelItem()).toBe(false);
    panel.set('collapsed');
    expect(component.showIntroPanelItem()).toBe(false);
    panel.set('hidden');
    expect(component.showIntroPanelItem()).toBe(true);
    component.showIntroPanel();
    expect(panel.state()).toBe('expanded');
    expect(component.showIntroPanelItem()).toBe(false);
  });

  it('never appears without a configured film, or for a project that is not a Space project', () => {
    const { component, currentProject } = create({});
    TestBed.inject(ProjectIntroPanelStateService).set('hidden');
    expect(component.showIntroPanelItem()).toBe(false);

    TestBed.resetTestingModule();
    const other = create({ overview: { en: INTRO_VIDEO_EN } });
    TestBed.inject(ProjectIntroPanelStateService).set('hidden');
    other.currentProject.next({
      ref: { storeId: 'github.com', projectId: 'owner/repo' },
    });
    expect(other.component.showIntroPanelItem()).toBe(false);
    currentProject.complete();
  });
});
