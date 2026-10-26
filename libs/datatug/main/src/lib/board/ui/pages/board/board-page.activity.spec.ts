import {
  CUSTOM_ELEMENTS_SCHEMA,
  provideZonelessChangeDetection,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { ErrorLogger } from '@sneat/core';
import type { Board } from '@datatug/board-models';
import type { WalkthroughActivity } from '@datatug/product-profiles/tab-runtime';
import { BehaviorSubject, Subject, map, of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BoardPageComponent } from './board-page.component';
import { ProjectAssetsReadService } from '../../../../services/project/project-assets-read.service';
import { DatatugNavContextService } from '../../../../services/nav/datatug-nav-context.service';
import { QueryParamsService } from '../../../../core/services/QueryParamsService';
import { routingParamBoard } from '../../../../core/datatug-routing-params';
import { TutorialBoardRuntime } from '../../../core/tutorial-board-runtime';
import { ProductActivityService } from '../../../../services/product-activity.service';
import type { IProjectRef } from '../../../../core/project-context';

const ref: IProjectRef = {
  storeId: 'github.com',
  projectId: 'datatug-demo-project@datatug@demo-project-1',
};

const board: Board = {
  id: 'showcase',
  title: 'Showcase',
  parameters: [{ id: 'amount', type: 'number' }],
  rows: [
    {
      cards: [
        { id: 'first', title: 'First card' },
        { id: 'second', title: 'Second card' },
      ],
    },
  ],
};

describe('BoardPage product activity publications', () => {
  let fixture: ComponentFixture<BoardPageComponent>;
  let page: BoardPageComponent;
  let boardResult: Subject<Board>;
  let seen: WalkthroughActivity[];

  async function mount(initialMode: string | null = null): Promise<void> {
    sessionStorage.clear();
    const mode = new BehaviorSubject<string | null>(initialMode);
    const queryParamMap = mode.asObservable().pipe(
      map((value) => ({
        get: (key: string) =>
          key === 'mode' ? value : key === 'env' ? null : null,
      })),
    );
    boardResult = new Subject<Board>();
    const route = {
      queryParamMap,
      paramMap: of({
        get: (key: string) => (key === routingParamBoard ? board.id : null),
      }),
      snapshot: {
        paramMap: {
          get: (key: string) => (key === routingParamBoard ? board.id : null),
        },
      },
    };
    await TestBed.configureTestingModule({
      imports: [BoardPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ErrorLogger, useValue: { logError: vi.fn() } },
        {
          provide: ProjectAssetsReadService,
          useValue: { board: vi.fn(() => boardResult.asObservable()) },
        },
        { provide: ActivatedRoute, useValue: route },
        { provide: Router, useValue: { navigate: vi.fn() } },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of({ ref }),
            currentEnv: of(undefined),
            setCurrentEnvironment: vi.fn(),
          },
        },
        {
          provide: QueryParamsService,
          useValue: { setQueryParameter: vi.fn() },
        },
      ],
    })
      .overrideComponent(BoardPageComponent, {
        set: {
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [TutorialBoardRuntime],
        },
      })
      .compileComponents();
    fixture = TestBed.createComponent(BoardPageComponent);
    page = fixture.componentInstance;
    seen = [];
    TestBed.inject(ProductActivityService).subscribe((activity) =>
      seen.push(activity),
    );
    boardResult.next(board);
    await fixture.whenStable();
  }

  beforeEach(() => {
    seen = [];
  });

  it('publishes route.loaded only after the board data settles, with the exact project', async () => {
    await mount();
    expect(seen).toEqual([
      {
        signal: 'route.loaded',
        project: ref,
        routeKind: 'board',
        assetIds: ['showcase'],
      },
    ]);
  });

  it('publishes a user parameter edit with the native numeric lexeme', async () => {
    await mount();
    seen.length = 0;
    const parameter = page
      .parameters()
      ?.find((candidate) => candidate.def.id === 'amount');
    if (!parameter) throw new Error('The board fixture parameter is missing');

    page.onParameterInput(parameter, '1000.00');
    page.onParameterInput(parameter, 'not-a-number');

    expect(seen).toEqual([
      {
        signal: 'parameter.set',
        project: ref,
        owner: 'board',
        ownerId: 'showcase',
        name: 'amount',
        value: { kind: 'number', lexeme: '1000.00' },
      },
    ]);
  });

  it('publishes a lookup pick as the board parameter value', async () => {
    await mount();
    seen.length = 0;
    const parameter = page
      .parameters()
      ?.find((candidate) => candidate.def.id === 'amount');
    if (!parameter) throw new Error('The board fixture parameter is missing');

    page.onLookupPicked(parameter, {
      value: 42,
      key: { type: 'integer', value: '42' },
    });

    expect(seen).toMatchObject([
      {
        signal: 'parameter.set',
        owner: 'board',
        ownerId: 'showcase',
        name: 'amount',
        value: { kind: 'number', lexeme: '42' },
      },
    ]);
  });

  it('publishes tutorial progress from the working copy, never the canonical cards', async () => {
    await mount('tutorial');
    await vi.waitFor(() => expect(page.tutorialBoard()).toBeTruthy());
    seen.length = 0;

    page.addNextTutorialCard();

    expect(seen).toMatchObject([
      {
        signal: 'board-tutorial.progress',
        project: ref,
        boardId: 'showcase',
        complete: false,
        cards: ['first'],
      },
    ]);

    page.restartTutorial();

    expect(seen[seen.length - 1]).toMatchObject({
      signal: 'board-tutorial.progress',
      boardId: 'showcase',
      cards: [],
    });
    // The saved board was never mutated by progress publication.
    expect(page.boardDef()?.rows?.[0]?.cards?.map((card) => card.id)).toEqual([
      'first',
      'second',
    ]);

    fixture.destroy();
  });
});
