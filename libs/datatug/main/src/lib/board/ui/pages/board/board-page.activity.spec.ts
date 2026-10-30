import {
  CUSTOM_ELEMENTS_SCHEMA,
  provideZonelessChangeDetection,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { ErrorLogger } from '@sneat/core';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import type { Board } from '@datatug/board-models';
import type { WalkthroughActivity } from '@datatug/product-profiles/tab-runtime';
import { BehaviorSubject, Subject, map } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BoardPageComponent } from './board-page.component';
import { ProjectAssetsReadService } from '../../../../services/project/project-assets-read.service';
import { DatatugNavContextService } from '../../../../services/nav/datatug-nav-context.service';
import { QueryParamsService } from '../../../../core/services/QueryParamsService';
import { routingParamBoard } from '../../../../core/datatug-routing-params';
import { TutorialBoardRuntime } from '../../../core/tutorial-board-runtime';
import { ProductActivityService } from '../../../../services/product-activity.service';
import { GITHUB_AUTHORITY_CHANGED_EVENT } from '../../../../services/repo/github/github-user-token';
import type { IProjectRef } from '../../../../core/project-context';

const ref: IProjectRef = {
  storeId: 'github.com',
  projectId: 'datatug-demo-project@datatug@demo-project-1',
};

const otherRef: IProjectRef = {
  storeId: 'github.com',
  projectId: 'another-project',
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

const typedBoard: Board = {
  ...board,
  parameters: [
    { id: 'amount', type: 'number' },
    { id: 'active', type: 'boolean' },
    { id: 'name', type: 'string' },
  ],
};

/** The same board ids with a loaded default that equals the counterexample draft. */
const defaultedTypedBoard: Board = {
  ...typedBoard,
  parameters: [
    { id: 'amount', type: 'number' },
    { id: 'active', type: 'boolean' },
    { id: 'name', type: 'string', defaultValue: 'C-1' },
  ],
};

/** A genuinely different board whose `name` definition/default matches the old draft. */
const replacementBoard: Board = {
  id: 'other-board',
  title: 'Other board',
  parameters: [{ id: 'name', type: 'string', defaultValue: 'C-1' }],
  rows: [{ cards: [{ id: 'other', title: 'Other card' }] }],
};

/**
 * The same board id re-read with fresh definition objects (the SDK may hand a
 * new object for the same id); the `name` default matches the old draft.
 */
function reloadedTypedBoard(): Board {
  return {
    ...defaultedTypedBoard,
    parameters: [
      { id: 'amount', type: 'number' },
      { id: 'active', type: 'boolean' },
      { id: 'name', type: 'string', defaultValue: 'C-1' },
    ],
    rows: [{ cards: [{ id: 'first', title: 'First card' }] }],
  };
}

interface TestRouteParamMap {
  get(key: string): string | null;
}

function routeParamMap(id: string): TestRouteParamMap {
  return {
    get: (key: string) => (key === routingParamBoard ? id : null),
  };
}

interface TestAuthState {
  readonly status: string;
  readonly user?: { readonly uid?: string };
}

/** The actual accepted no-detail event a replaced/forgotten/refused GitHub credential announces. */
function replaceGithubAuthority(): void {
  globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
}

describe('BoardPage product activity publications', () => {
  let fixture: ComponentFixture<BoardPageComponent>;
  let page: BoardPageComponent;
  let seen: WalkthroughActivity[];
  let project: BehaviorSubject<{ ref: IProjectRef }>;
  let authState: BehaviorSubject<TestAuthState>;
  let boardFor: (value: IProjectRef) => Subject<Board>;
  let routeParams: BehaviorSubject<TestRouteParamMap>;

  function parameterFacts(): WalkthroughActivity[] {
    return seen.filter((activity) => activity.signal === 'parameter.set');
  }

  async function mount(
    initialMode: string | null = null,
    options: { readonly realTemplate?: boolean } = {},
  ): Promise<void> {
    sessionStorage.clear();
    const mode = new BehaviorSubject<string | null>(initialMode);
    const queryParamMap = mode.asObservable().pipe(
      map((value) => ({
        get: (key: string) =>
          key === 'mode' ? value : key === 'env' ? null : null,
      })),
    );
    const subjects = new Map<string, Subject<Board>>();
    boardFor = (value: IProjectRef) => {
      const key = `${value.storeId}/${value.projectId}`;
      let subject = subjects.get(key);
      if (!subject) {
        subject = new Subject<Board>();
        subjects.set(key, subject);
      }
      return subject;
    };
    project = new BehaviorSubject({ ref });
    authState = new BehaviorSubject<TestAuthState>({
      status: 'authenticated',
      user: { uid: 'sarah' },
    });
    routeParams = new BehaviorSubject<TestRouteParamMap>(routeParamMap(board.id));
    const route = {
      queryParamMap,
      paramMap: routeParams,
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
          useValue: {
            board: vi.fn((value: IProjectRef) => boardFor(value).asObservable()),
          },
        },
        { provide: ActivatedRoute, useValue: route },
        { provide: Router, useValue: { navigate: vi.fn() } },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: project,
            currentEnv: new BehaviorSubject(undefined),
            setCurrentEnvironment: vi.fn(),
          },
        },
        {
          provide: QueryParamsService,
          useValue: { setQueryParameter: vi.fn() },
        },
        { provide: SneatAuthStateService, useValue: { authState } },
        {
          provide: AgentContextService,
          useValue: {
            contextFor: vi.fn(() => ({ securityContextId: () => '' })),
          },
        },
      ],
    })
      .overrideComponent(BoardPageComponent, {
        set: {
          ...(options.realTemplate ? { imports: [] } : { template: '' }),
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
    if (options.realTemplate) fixture.detectChanges();
  }

  async function settle(
    value: IProjectRef = ref,
    data: Board = board,
  ): Promise<void> {
    boardFor(value).next(data);
    await fixture.whenStable();
  }

  function control(id: string): HTMLElement {
    const input = fixture.nativeElement.querySelector(
      `ion-item[title="@${id}"] ion-input`,
    );
    if (!input) throw new Error(`The mounted board control ${id} is missing`);
    return input as HTMLElement;
  }

  function fire(input: HTMLElement, type: 'ionInput' | 'ionChange', value: unknown): void {
    input.dispatchEvent(new CustomEvent(type, { detail: { value } }));
  }

  beforeEach(() => {
    seen = [];
  });

  it('publishes route.loaded only after the board data settles, with the exact project', async () => {
    await mount();
    expect(seen).toEqual([]);
    await settle();
    expect(seen).toEqual([
      {
        signal: 'route.loaded',
        project: ref,
        routeKind: 'board',
        assetIds: ['showcase'],
      },
    ]);
  });

  it('mounts the real template: several ionInput drafts publish nothing but keep the native value', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, typedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('amount'), 'ionInput', '1000.00');
    await fixture.whenStable();
    fire(control('amount'), 'ionInput', '1e3');
    await fixture.whenStable();

    // Ordinary live drafts update the actual native value/preview context.
    expect(
      page.parameters()?.find((candidate) => candidate.def.id === 'amount')
        ?.val,
    ).toBe('1e3');
    expect(page.boardContext().parameters['amount']).toEqual({
      type: 'number',
      value: 1000,
    });
    // No publication on any draft.
    expect(seen).toEqual([]);
  });

  it('mounts the real template: an actual ionChange publishes one typed fact without replaying native work', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, typedBoard);
    fixture.detectChanges();
    seen.length = 0;

    // number: 0 keeps its typed numeric lexeme, and the commit must not rerun
    // setParameterValue/forgetLookupOrigin/query or preview work.
    fire(control('amount'), 'ionInput', '0');
    await fixture.whenStable();
    const parametersBefore = page.parameters();
    const contextBefore = page.boardContext();
    fire(control('amount'), 'ionChange', '0');
    await fixture.whenStable();
    expect(page.parameters()).toBe(parametersBefore);
    expect(page.boardContext()).toBe(contextBefore);

    // boolean: false is a real committed scalar, not an absent value.
    fire(control('active'), 'ionInput', 'false');
    await fixture.whenStable();
    fire(control('active'), 'ionChange', 'false');
    await fixture.whenStable();

    // string path.
    fire(control('name'), 'ionInput', 'C-1');
    await fixture.whenStable();
    fire(control('name'), 'ionChange', 'C-1');
    await fixture.whenStable();

    expect(
      seen.filter((activity) => activity.signal === 'parameter.set'),
    ).toEqual([
      {
        signal: 'parameter.set',
        project: ref,
        owner: 'board',
        ownerId: 'showcase',
        name: 'amount',
        value: { kind: 'number', lexeme: '0' },
      },
      {
        signal: 'parameter.set',
        project: ref,
        owner: 'board',
        ownerId: 'showcase',
        name: 'active',
        value: { kind: 'boolean', value: false },
      },
      {
        signal: 'parameter.set',
        project: ref,
        owner: 'board',
        ownerId: 'showcase',
        name: 'name',
        value: { kind: 'string', value: 'C-1' },
      },
    ]);
  });

  it('mounts the real template: invalid, cleared and stale event values publish nothing', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, typedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('amount'), 'ionInput', 'not-a-number');
    await fixture.whenStable();
    fire(control('amount'), 'ionChange', 'not-a-number');
    await fixture.whenStable();

    fire(control('name'), 'ionInput', '');
    await fixture.whenStable();
    fire(control('name'), 'ionChange', '');
    await fixture.whenStable();

    // A foreign/stale event raw never acquires the already-applied draft.
    fire(control('amount'), 'ionInput', '5');
    await fixture.whenStable();
    fire(control('amount'), 'ionChange', '6');
    await fixture.whenStable();

    expect(seen).toEqual([]);
    // The unmatched event never applied a new native value: the genuine draft
    // remains '5', and the foreign '6' is not assigned this owner.
    expect(page.parameters()?.find((c) => c.def.id === 'amount')?.val).toBe('5');
    expect(page.parameterErrors()['amount']).toBeUndefined();
  });

  it('mounts the real template: a draft with no actual change event publishes nothing', async () => {
    // Ionic fires ionChange only when the native value actually changed; an
    // unchanged input emits no commit event (this mounted draft proves the
    // publisher is not bound to the input event).
    await mount(null, { realTemplate: true });
    await settle(ref, typedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('name'), 'ionInput', 'same');
    await fixture.whenStable();
    fire(control('name'), 'ionInput', 'same');
    await fixture.whenStable();

    expect(seen).toEqual([]);
  });

  it('withholds a draft commit after the actual same-UID GitHub authority changes', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, typedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('name'), 'ionInput', 'C-1');
    await fixture.whenStable();
    replaceGithubAuthority();
    fire(control('name'), 'ionChange', 'C-1');
    await fixture.whenStable();

    expect(seen).toEqual([]);
  });

  it('withholds a draft commit after a leave and re-enter', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, typedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('name'), 'ionInput', 'C-1');
    await fixture.whenStable();
    page.ionViewWillLeave();
    page.ionViewWillEnter();
    fire(control('name'), 'ionChange', 'C-1');
    await fixture.whenStable();

    expect(
      seen.filter((activity) => activity.signal === 'parameter.set'),
    ).toEqual([]);
  });

  it('withholds a draft commit after destroy', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, typedBoard);
    fixture.detectChanges();
    const parameter = page
      .parameters()
      ?.find((candidate) => candidate.def.id === 'name');
    if (!parameter) throw new Error('The board fixture parameter is missing');
    page.onParameterInput(parameter, 'C-1');
    fixture.destroy();

    page.onParameterCommit(parameter, 'C-1');

    expect(
      seen.filter((activity) => activity.signal === 'parameter.set'),
    ).toEqual([]);
  });

  it('applies a lookup pick ordinarily without publishing its unproven origin', async () => {
    await mount();
    await settle();
    seen.length = 0;
    const parameter = page
      .parameters()
      ?.find((candidate) => candidate.def.id === 'amount');
    if (!parameter) throw new Error('The board fixture parameter is missing');

    page.onLookupPicked(parameter, {
      value: 42,
      key: { type: 'integer', value: '42' },
    });

    expect(seen).toEqual([]);
    expect(page.lookupOrigins()['amount']).toBe(true);
    expect(
      page.boardContext().parameters['amount'],
    ).toMatchObject({ type: 'number', value: 42 });
  });

  it('publishes tutorial progress from the working copy, never the canonical cards', async () => {
    await mount('tutorial');
    await settle();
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

  it('never publishes a pending load after the signed-in principal changes', async () => {
    await mount();
    authState.next({ status: 'authenticated', user: { uid: 'someone-else' } });
    await settle();
    expect(seen).toEqual([]);
  });

  it('never publishes a pending load after the actual same-UID GitHub authority changes', async () => {
    await mount();
    replaceGithubAuthority();
    await settle();
    expect(seen).toEqual([]);
  });

  it('withholds old board facts and actions after the actual GitHub authority changes', async () => {
    await mount();
    await settle();
    seen.length = 0;
    replaceGithubAuthority();
    const parameter = page
      .parameters()
      ?.find((candidate) => candidate.def.id === 'amount');
    if (!parameter) throw new Error('The board fixture parameter is missing');

    page.ionViewWillEnter();
    page.onParameterInput(parameter, '1000');

    expect(seen).toEqual([]);

    // A native reread under the new authority is the only way back.
    page.retryLoad();
    await settle();
    expect(seen).toEqual([
      {
        signal: 'route.loaded',
        project: ref,
        routeKind: 'board',
        assetIds: ['showcase'],
      },
    ]);
  });

  it('withholds working tutorial state after the actual GitHub authority changes', async () => {
    await mount('tutorial');
    await settle();
    await vi.waitFor(() => expect(page.tutorialBoard()).toBeTruthy());
    seen.length = 0;

    replaceGithubAuthority();
    page.addNextTutorialCard();

    expect(seen).toEqual([]);
  });

  it('never publishes a pending load after the project ref changes', async () => {
    await mount();
    project.next({ ref: otherRef });
    // The first ref's late data must not appear under either project.
    boardFor(ref).next(board);
    await fixture.whenStable();
    expect(seen).toEqual([]);
    await settle(otherRef);
    expect(seen).toEqual([
      {
        signal: 'route.loaded',
        project: otherRef,
        routeKind: 'board',
        assetIds: ['showcase'],
      },
    ]);
  });

  it('stays silent while hidden and emits one new visit event after re-entry', async () => {
    await mount();
    page.ionViewWillEnter();
    page.ionViewWillLeave();
    boardFor(ref).next(board);
    await fixture.whenStable();
    expect(seen).toEqual([]);

    page.ionViewWillEnter();
    await fixture.whenStable();
    expect(seen).toEqual([
      {
        signal: 'route.loaded',
        project: ref,
        routeKind: 'board',
        assetIds: ['showcase'],
      },
    ]);
  });

  it('emits once per genuine cached revisit but not for a same-visit reload', async () => {
    await mount();
    page.ionViewWillEnter();
    await settle();
    expect(seen).toHaveLength(1);

    // A same-visit retry/app reload of the same asset is not a new route visit.
    page.retryLoad();
    await settle();
    expect(seen).toHaveLength(1);

    // A genuine leave and re-enter is.
    page.ionViewWillLeave();
    page.ionViewWillEnter();
    await fixture.whenStable();
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual(seen[0]);
  });

  it('publishes nothing when the board read fails', async () => {
    await mount();
    boardFor(ref).error(new Error('The board could not be read.'));
    await fixture.whenStable();
    expect(seen).toEqual([]);
  });

  it('mounts the real template: a board1 draft cannot commit against a replacement board2 definition with the same value', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, defaultedTypedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('name'), 'ionInput', 'C-1');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([]);

    // The same project/authority/visible visit genuinely moves to another board.
    routeParams.next(routeParamMap('other-board'));
    await fixture.whenStable();
    // The actual native response adopts a DIFFERENT `name` definition whose
    // loaded default is exactly the value the old draft typed.
    await settle(ref, replacementBoard);
    fixture.detectChanges();

    // The template reuses the control (track p.def.id) and supplies board2's
    // current parameter, so raw/native value equality alone would pass.
    fire(control('name'), 'ionChange', 'C-1');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([]);

    // A genuinely new draft/change on board2 is one board2 fact.
    fire(control('name'), 'ionInput', 'D-2');
    await fixture.whenStable();
    fire(control('name'), 'ionChange', 'D-2');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([
      {
        signal: 'parameter.set',
        project: ref,
        owner: 'board',
        ownerId: 'other-board',
        name: 'name',
        value: { kind: 'string', value: 'D-2' },
      },
    ]);
  });

  it('mounts the real template: a same-board reload with a fresh definition/default cannot inherit the old draft', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, defaultedTypedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('name'), 'ionInput', 'C-1');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([]);

    page.retryLoad();
    await fixture.whenStable();
    await settle(ref, reloadedTypedBoard());
    fixture.detectChanges();

    fire(control('name'), 'ionChange', 'C-1');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([]);

    fire(control('name'), 'ionInput', 'Z-9');
    await fixture.whenStable();
    fire(control('name'), 'ionChange', 'Z-9');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([
      {
        signal: 'parameter.set',
        project: ref,
        owner: 'board',
        ownerId: 'showcase',
        name: 'name',
        value: { kind: 'string', value: 'Z-9' },
      },
    ]);
  });

  it('mounts the real template: another native read reusing the same canonical board object still ends the prior draft', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, defaultedTypedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('name'), 'ionInput', 'C-1');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([]);

    // The SDK hands back the very same board object: pointer inequality is not
    // the boundary, the fresh admission/read generation is.
    page.retryLoad();
    await fixture.whenStable();
    await settle(ref, defaultedTypedBoard);
    fixture.detectChanges();

    fire(control('name'), 'ionChange', 'C-1');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([]);

    fire(control('name'), 'ionInput', 'R-4');
    await fixture.whenStable();
    fire(control('name'), 'ionChange', 'R-4');
    await fixture.whenStable();
    expect(parameterFacts()).toHaveLength(1);
    expect(parameterFacts()[0]).toMatchObject({
      ownerId: 'showcase',
      name: 'name',
      value: { kind: 'string', value: 'R-4' },
    });
  });

  it('mounts the real template: a replacement response from one native read ends the prior draft even with matching ids and value', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, defaultedTypedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('name'), 'ionInput', 'C-1');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([]);

    // No route change and no retry: the same inner read emits a replacement
    // board with the same id, a fresh definition and the matching default.
    boardFor(ref).next(reloadedTypedBoard());
    await fixture.whenStable();
    fixture.detectChanges();

    fire(control('name'), 'ionChange', 'C-1');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([]);

    fire(control('name'), 'ionInput', 'N-3');
    await fixture.whenStable();
    fire(control('name'), 'ionChange', 'N-3');
    await fixture.whenStable();
    expect(parameterFacts()).toHaveLength(1);
    expect(parameterFacts()[0]).toMatchObject({
      ownerId: 'showcase',
      name: 'name',
      value: { kind: 'string', value: 'N-3' },
    });
  });

  it('mounts the real template: a pending reload gap and read error emit no stale draft fact', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, defaultedTypedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('name'), 'ionInput', 'C-1');
    await fixture.whenStable();
    const drafted = page
      .parameters()
      ?.find((candidate) => candidate.def.id === 'name');
    if (!drafted) throw new Error('The board fixture parameter is missing');

    page.retryLoad();
    await fixture.whenStable();
    // During the gap the old wrapper cannot commit, even with the same raw.
    page.onParameterCommit(drafted, 'C-1');
    expect(parameterFacts()).toEqual([]);

    // A replacement read that fails leaves no admission to publish under.
    boardFor(ref).error(new Error('The board could not be read.'));
    await fixture.whenStable();
    page.onParameterCommit(drafted, 'C-1');
    expect(parameterFacts()).toEqual([]);
  });

  it('mounts the real template: a pending reload then a same-id adoption still cannot revive the old draft', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, defaultedTypedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('name'), 'ionInput', 'C-1');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([]);

    page.retryLoad();
    await fixture.whenStable();
    await settle(ref, reloadedTypedBoard());
    fixture.detectChanges();

    fire(control('name'), 'ionChange', 'C-1');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([]);
  });

  it('mounts the real template: several live drafts on a stable admitted board commit one typed fact each without replaying setter work', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, defaultedTypedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('amount'), 'ionInput', '1000.00');
    await fixture.whenStable();
    fire(control('amount'), 'ionInput', '1e3');
    await fixture.whenStable();
    fire(control('name'), 'ionInput', 'C-1');
    await fixture.whenStable();

    expect(parameterFacts()).toEqual([]);
    expect(
      page.parameters()?.find((candidate) => candidate.def.id === 'amount')
        ?.val,
    ).toBe('1e3');
    expect(page.boardContext().parameters['amount']).toEqual({
      type: 'number',
      value: 1000,
    });

    const parametersBefore = page.parameters();
    const contextBefore = page.boardContext();
    fire(control('name'), 'ionChange', 'C-1');
    await fixture.whenStable();
    expect(page.parameters()).toBe(parametersBefore);
    expect(page.boardContext()).toBe(contextBefore);
    expect(parameterFacts()).toEqual([
      {
        signal: 'parameter.set',
        project: ref,
        owner: 'board',
        ownerId: 'showcase',
        name: 'name',
        value: { kind: 'string', value: 'C-1' },
      },
    ]);

    // A distinct real commit on the same stable admitted board is not globally
    // suppressed.
    fire(control('amount'), 'ionChange', '1e3');
    await fixture.whenStable();
    expect(parameterFacts()).toHaveLength(2);
    expect(parameterFacts()[1]).toMatchObject({
      ownerId: 'showcase',
      name: 'amount',
      value: { kind: 'number', lexeme: '1e3' },
    });
  });

  it('mounts the real template: ordinary parameter and tutorial working-copy edits are not new board reads', async () => {
    await mount('tutorial', { realTemplate: true });
    await settle(ref, defaultedTypedBoard);
    await vi.waitFor(() => expect(page.tutorialBoard()).toBeTruthy());
    fixture.detectChanges();
    seen.length = 0;

    fire(control('name'), 'ionInput', 'C-1');
    await fixture.whenStable();
    const amount = page
      .parameters()
      ?.find((candidate) => candidate.def.id === 'amount');
    if (!amount) throw new Error('The board fixture parameter is missing');
    page.setParameterValue(amount, '7');
    page.addNextTutorialCard();
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([]);

    fire(control('name'), 'ionChange', 'C-1');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([
      {
        signal: 'parameter.set',
        project: ref,
        owner: 'board',
        ownerId: 'showcase',
        name: 'name',
        value: { kind: 'string', value: 'C-1' },
      },
    ]);
    fixture.destroy();
  });

  it('mounts the real template: a lookup pick cannot borrow the prior typed draft', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, defaultedTypedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('name'), 'ionInput', 'C-1');
    await fixture.whenStable();
    const parameter = page
      .parameters()
      ?.find((candidate) => candidate.def.id === 'name');
    if (!parameter) throw new Error('The board fixture parameter is missing');

    page.onLookupPicked(parameter, {
      value: 'L-2',
      key: { type: 'string', value: 'L-2' },
    });
    await fixture.whenStable();
    fire(control('name'), 'ionChange', 'L-2');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([]);
    expect(page.lookupOrigins()['name']).toBe(true);
  });

  it('mounts the real template: a programmatic replacement cannot borrow the prior typed draft', async () => {
    await mount(null, { realTemplate: true });
    await settle(ref, defaultedTypedBoard);
    fixture.detectChanges();
    seen.length = 0;

    fire(control('name'), 'ionInput', 'C-1');
    await fixture.whenStable();
    const parameter = page
      .parameters()
      ?.find((candidate) => candidate.def.id === 'name');
    if (!parameter) throw new Error('The board fixture parameter is missing');

    // A default/hydration replacement is not the typed draft.
    page.setParameterValue(parameter, 'M-8');
    await fixture.whenStable();
    fire(control('name'), 'ionChange', 'M-8');
    await fixture.whenStable();
    expect(parameterFacts()).toEqual([]);
  });
});
