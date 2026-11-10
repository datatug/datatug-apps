import { ParameterLookupButtonComponent } from '../components/parameters/parameter-lookup-button.component';
import { ProjectLifecycleService } from '../project/lifecycle/project-lifecycle.service';
import { Component, input, output, signal } from '@angular/core';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { By } from '@angular/platform-browser';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { convertToParamMap } from '@angular/router';
import { AlertController } from '@ionic/angular';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import {
  type ProjectCard,
  validBoardParameterDefinitions,
} from '@datatug/board-models';
import { QueriesService } from '../queries/queries.service';
import { ProjectCardViewComponent } from './project-card-view.component';
import { BoardCardComponent } from '../board/ui/components/board-card/board-card.component';
import { CardPageComponent } from './card-page.component';
import { CardParametersEditorComponent } from './card-parameters-editor.component';
import { CardWidgetEditorComponent } from './card-widget-editor.component';
import { CardNotFoundError } from './project-cards.service';
import {
  CardsHarness,
  allText,
  configureCardsPage,
  demoRef,
} from './cards-test-harness.spec-helper';

@Component({
  selector: 'sneat-datatug-project-card-view',
  template: '<p class="view">view {{ card().id }} {{ json() }}</p>',
})
class CardViewStub {
  readonly card = input.required<ProjectCard>();
  readonly parameterValues = input<Record<string, unknown>>({});
  readonly projectRef = input<unknown>();
  readonly environment = input<string>();
  readonly boardContext = input<unknown>();
  readonly cache = input<unknown>();
  readonly showHeader = input(true);
  readonly showInputs = input(true);
  readonly parameterValuesChange = output<Record<string, unknown>>();
  refresh = vi.fn();
  json = () => JSON.stringify(this.parameterValues());
}

// Only the final renderer is stubbed: the real Card view still owns its required-value guard.
@Component({
  selector: 'sneat-datatug-board-card',
  template: '<p data-test="preview-renderer">Renderer</p>',
})
class BoardRendererStub {
  readonly bare = input(false);
  readonly cardMode = input(false);
  readonly boarCardDef = input<unknown>();
  readonly boardContext = input<unknown>();
  readonly projectRef = input<unknown>();
  readonly boardId = input<string>();
  readonly resultCache = input<unknown>();
}

@Component({ selector: 'sneat-datatug-parameter-lookup-button', template: '' })
class PreviewLookupStub {
  readonly parameter = input<unknown>();
  readonly context = input<unknown>();
  readonly currentValue = input<unknown>();
  readonly picked = output<unknown>();
}

const saved: ProjectCard = {
  id: 'customer',
  title: 'Customer',
  description: 'One customer',
  display: 'panel',
  parameters: [
    {
      id: 'customerId',
      type: 'string',
      isRequired: true,
      match: [{ column: 'CustomerID' }],
    },
  ],
  widget: {
    name: 'tabs',
    data: {
      tabs: [
        {
          id: 'main',
          title: 'Main',
          widgets: [
            { name: 'text', data: { markdown: 'Hello {{customerId}}' } },
          ],
        },
      ],
    },
  },
};

describe('CardPageComponent', () => {
  let fixture: ComponentFixture<CardPageComponent>;
  let harness: CardsHarness;
  const alertCreate = vi.fn();
  const manage = vi.fn();
  const getQueriesFolder = vi.fn();

  async function create(
    options: Parameters<typeof configureCardsPage>[1] = {},
  ): Promise<void> {
    manage.mockReset().mockResolvedValue(undefined);
    alertCreate.mockReset().mockResolvedValue({ present: vi.fn() });
    getQueriesFolder.mockReset().mockReturnValue(
      of({
        items: [
          {
            id: 'customers/by-id',
            title: 'Customer by id',
            parameters: [{ id: 'id', type: 'string', isRequired: true }],
          },
        ],
      }),
    );
    harness = configureCardsPage(CardPageComponent, {
      imports: [
        CardParametersEditorComponent,
        CardWidgetEditorComponent,
        CardViewStub,
      ],
      ...options,
      extraProviders: [
        { provide: ProjectLifecycleService, useValue: { manage } },
        { provide: AlertController, useValue: { create: alertCreate } },
        { provide: QueriesService, useValue: { getQueriesFolder } },
        ...(options?.extraProviders ?? []),
      ],
    });
    await TestBed.compileComponents();
    fixture = TestBed.createComponent(CardPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
  }
  const el = () => fixture.nativeElement as HTMLElement;
  const qn = <T extends Element = HTMLElement>(selector: string) =>
    el().querySelector(selector) as T | null;
  const q = <T extends Element = HTMLElement>(selector: string): T => {
    const found = qn<T>(selector);
    if (!found) throw new Error(`Missing ${selector}`);
    return found;
  };
  const field = (name: string) => q(`[data-field="${name}"]`);
  const type = async (name: string, value: string, event = 'ionInput') => {
    field(name).dispatchEvent(new CustomEvent(event, { detail: { value } }));
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const save = () => q<HTMLButtonElement>('[data-action="save"]');
  const json = () => q<HTMLTextAreaElement>('textarea[data-field="json"]');
  const openTab = async (tab: string) => {
    q(`ion-segment[aria-label="Card editor view"]`).dispatchEvent(
      new CustomEvent('ionChange', { detail: { value: tab } }),
    );
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const settleTimers = async () => {
    await new Promise((r) => setTimeout(r, 380));
    await fixture.whenStable();
    fixture.detectChanges();
  };
  /** The element once it has rendered: a fixed wait is not enough when the whole suite runs in parallel. */
  const rendered = async <T extends Element = HTMLElement>(
    selector: string,
    timeoutMs = 3000,
  ): Promise<T> => {
    const deadline = Date.now() + timeoutMs;
    while (!qn(selector) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
      await fixture.whenStable();
      fixture.detectChanges();
    }
    return q<T>(selector);
  };

  describe('new card', () => {
    it('starts from a template with one tab and one text widget that already validates', async () => {
      await create({ data: { newCard: true } });
      expect((field('title') as unknown as { value: string }).value).toBe(
        'New card',
      );
      expect(el().querySelectorAll('[data-tab-row]')).toHaveLength(1);
      expect(el().querySelectorAll('[data-widget-row]')).toHaveLength(1);
      expect(qn('[data-test="problem"]')).toBeNull();
      expect(
        save().hasAttribute('disabled') ||
          (save() as never as { disabled: boolean }).disabled,
      ).toBe(false);
    });

    it('derives the id from the title, with a numeric suffix when taken', async () => {
      await create({
        data: { newCard: true },
        service: {
          listCards: vi.fn(() => of([{ id: 'customer', title: 'Customer' }])),
        },
      });
      await type('title', 'Customer');
      expect((field('id') as unknown as { value: string }).value).toBe(
        'customer-2',
      );
      await type('title', 'Order details');
      expect((field('id') as unknown as { value: string }).value).toBe(
        'order-details',
      );
      // once the id is typed by hand it stays
      await type('id', 'my_card');
      await type('title', 'Something else');
      expect((field('id') as unknown as { value: string }).value).toBe(
        'my_card',
      );
    });

    it('creates the card, then opens its page without leaving the form in the history', async () => {
      await create({ data: { newCard: true } });
      harness.service['createCard'].mockReturnValue(of(undefined));
      await type('title', 'Customer');
      save().click();
      await fixture.whenStable();
      expect(harness.service['createCard']).toHaveBeenCalledTimes(1);
      const [ref, card, env] = harness.service['createCard'].mock.calls[0];
      expect(ref).toEqual(demoRef);
      expect(env).toBeUndefined();
      expect(card).toMatchObject({
        id: 'customer',
        title: 'Customer',
        display: 'panel',
      });
      expect(card).not.toHaveProperty('description');
      expect(card).not.toHaveProperty('parameters');
      expect(harness.router.parseUrl).toHaveBeenCalledWith(
        expect.stringContaining('/card/customer'),
      );
      expect(harness.router.navigateByUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          url: expect.stringContaining('/card/customer'),
        }),
        { replaceUrl: true },
      );
    });

    it('shows the backend error when saving fails and stays on the form', async () => {
      await create({ data: { newCard: true } });
      harness.service['createCard'].mockReturnValue(
        throwError(() => new Error('Card "new-card" already exists.')),
      );
      save().click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(qn('[data-test="save-error"]')?.textContent).toContain(
        'already exists',
      );
      expect(harness.router.navigateByUrl).not.toHaveBeenCalled();
    });

    it('explains why it cannot be saved and disables Save', async () => {
      await create({ data: { newCard: true } });
      await type('title', '   ');
      expect(qn('[data-test="problem"]')?.textContent).toContain(
        'Give the card a title',
      );
      expect((save() as never as { disabled: boolean }).disabled).toBe(true);
      await type('title', 'Fine');
      expect(qn('[data-test="problem"]')).toBeNull();
      await type('id', 'not valid!');
      expect(qn('[data-test="problem"]')?.textContent).toContain(
        'letters, digits',
      );
    });

    it('offers Save on the Preview tab too, so a phone can save from the preview', async () => {
      await create({ data: { newCard: true } });
      expect(qn('[data-action="save-from-preview"]')).toBeNull();
      await openTab('preview');
      const fromPreview = q(
        '[data-action="save-from-preview"]',
      ) as HTMLElement & { disabled: boolean };
      expect(fromPreview.closest('aside.preview')).not.toBeNull();
      expect(fromPreview.disabled).toBe(
        (save() as never as { disabled: boolean }).disabled,
      );
    });

    it('refuses an id already used by another card', async () => {
      await create({
        data: { newCard: true },
        service: {
          listCards: vi.fn(() => of([{ id: 'new-card', title: 'X' }])),
        },
      });
      // the suggested id steps past the existing card; typing the taken id is refused
      await type('id', 'new-card');
      expect(qn('[data-test="problem"]')?.textContent).toContain(
        'already exists',
      );
    });
  });

  describe('existing card', () => {
    it('loads from the URL id once the service answers, after the page rendered', async () => {
      const load = new Subject<ProjectCard>();
      await create({
        params: { cardId: 'customer' },
        service: { getCard: vi.fn(() => load) },
      });
      expect(qn('[aria-label="Loading card"]')).not.toBeNull();
      load.next(saved);
      await fixture.whenStable();
      expect((field('title') as unknown as { value: string }).value).toBe(
        'Customer',
      );
      expect((field('id') as unknown as { value: string }).value).toBe(
        'customer',
      );
      expect(harness.service['getCard']).toHaveBeenCalledWith(
        demoRef,
        'customer',
        undefined,
      );
      // the id of a saved card does not change
      expect(
        field('id').hasAttribute('disabled') ||
          (field('id') as never as { disabled: boolean }).disabled,
      ).toBe(true);
    });

    it('lists the Related entities and saved queries of a saved card', async () => {
      const related: ProjectCard = {
        ...saved,
        parameters: [
          {
            id: 'customerId',
            type: 'string',
            meta: { entity: 'Customer', field: 'ID' },
            match: [
              { entity: 'Customer', field: 'ID' },
              { table: 'Orders', column: 'CustomerID' },
            ],
          },
        ] as ProjectCard['parameters'],
        widget: {
          name: 'tabs',
          data: {
            tabs: [
              {
                id: 'orders',
                title: 'Orders',
                widgets: [
                  { name: 'SQL', data: { queryId: 'customers/by-id' } },
                ],
              },
            ],
          },
        } as ProjectCard['widget'],
      };
      await create({
        params: { cardId: 'customer' },
        service: { getCard: vi.fn(() => of(related)) },
      });
      expect(qn('[data-test="card-related"]')).not.toBeNull();
      expect(
        Array.from(el().querySelectorAll('[data-test="related-entity"]')).map(
          (a) => a.textContent?.trim(),
        ),
      ).toEqual(['Customer']);
      expect(
        Array.from(el().querySelectorAll('[data-test="related-query"]')).map(
          (a) => a.textContent?.trim(),
        ),
      ).toEqual(['Customer by id']);
    });

    it('says when the card does not exist', async () => {
      await create({
        params: { cardId: 'gone' },
        service: {
          getCard: vi.fn(() => throwError(() => new CardNotFoundError('gone'))),
        },
      });
      expect(allText(el())).toContain('Card not found');
      expect(allText(el())).toContain('There is no card "gone"');
    });

    it('shows a load error with Retry', async () => {
      const getCard = vi
        .fn()
        .mockReturnValueOnce(throwError(() => new Error('Agent unreachable')))
        .mockReturnValue(of(saved));
      await create({ params: { cardId: 'customer' }, service: { getCard } });
      expect(qn('[role="alert"]')?.textContent).toContain('Agent unreachable');
    });

    it('saves edits, shows Saved, and a reload shows the saved card', async () => {
      const store = { current: saved };
      await create({
        params: { cardId: 'customer' },
        service: {
          getCard: vi.fn(() => of(store.current)),
          saveCard: vi.fn((_r: unknown, card: ProjectCard) => {
            store.current = card;
            return of(card);
          }),
        },
      });
      expect((save() as never as { disabled: boolean }).disabled).toBe(true); // nothing changed yet
      await type('title', 'Customer 360');
      expect((save() as never as { disabled: boolean }).disabled).toBe(false);
      save().click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(harness.service['saveCard']).toHaveBeenCalledTimes(1);
      expect(harness.service['saveCard'].mock.calls[0][1]).toMatchObject({
        id: 'customer',
        title: 'Customer 360',
      });
      expect(allText(el())).toContain('Saved.');
      expect((save() as never as { disabled: boolean }).disabled).toBe(true);
      // leave and come back: the page reads the card again
      await type('description', 'unsaved note');
      fixture.componentInstance.ionViewWillEnter();
      expect(harness.service['getCard']).toHaveBeenCalledTimes(1); // unsaved edits are kept
      await type('description', 'One customer');
      await type('title', 'Customer 360');
      fixture.componentInstance.ionViewWillEnter();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(harness.service['invalidate']).toHaveBeenCalledWith(demoRef);
      expect((field('title') as unknown as { value: string }).value).toBe(
        'Customer 360',
      );
    });

    it('hides Save for a read-only project but still shows the card and preview', async () => {
      await create({
        params: { cardId: 'customer' },
        canWrite: false,
        canDelete: false,
        service: { getCard: vi.fn(() => of(saved)) },
      });
      expect(qn('[data-action="save"]')).toBeNull();
      expect(qn('[data-action="manage"]')).not.toBeNull();
      expect(allText(el())).toContain('read-only');
      await settleTimers();
      expect(qn('.view')?.textContent).toContain('view customer');
    });

    it('opens reference-aware management without falling back to direct deletion', async () => {
      await create({
        params: { cardId: 'customer' },
        service: {
          getCard: vi.fn(() => of(saved)),
          deleteCard: vi.fn(() => of(undefined)),
        },
      });
      q('[data-action="manage"]').click();
      await fixture.whenStable();
      expect(manage).toHaveBeenCalledWith(
        demoRef,
        { kind: 'card', id: 'customer' },
        'Customer',
        expect.objectContaining({ scopeCurrent: expect.any(Function) }),
      );
      expect(harness.service['deleteCard']).not.toHaveBeenCalled();
      expect(harness.router.navigateByUrl).not.toHaveBeenCalled();
      manage.mockResolvedValue({ refresh: true, action: 'archive' });
      q('[data-action="manage"]').click();
      await fixture.whenStable();
      expect(harness.service['deleteCard']).not.toHaveBeenCalled();
      expect(harness.router.navigateByUrl).toHaveBeenCalledWith(
        expect.objectContaining({ url: expect.stringContaining('/cards') }),
        { replaceUrl: true },
      );
    });

    it('offers usage review even when legacy direct deletion is unsupported', async () => {
      await create({
        params: { cardId: 'customer' },
        canDelete: false,
        service: { getCard: vi.fn(() => of(saved)) },
      });
      expect(qn('[data-action="manage"]')).not.toBeNull();
      expect(qn('[data-action="save"]')).not.toBeNull();
    });
    it('keeps one card identity across permission environments and fences a changed environment', async () => {
      await create({
        params: { cardId: 'customer' },
        query: { environment: 'prod' },
        service: { getCard: vi.fn(() => of(saved)) },
      });
      let finish: (value: {
        refresh: boolean;
        action: 'archive';
      }) => void = () => undefined;
      manage.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const pending = (
        fixture.componentInstance as unknown as { manageCard(): Promise<void> }
      ).manageCard();
      const [, object, , options] = manage.mock.calls[0];
      expect(object).toEqual({ kind: 'card', id: 'customer' });
      expect(options.environment).toBe('prod');
      expect(options.scopeCurrent()).toBe(true);
      harness.route.queryParamMap.next(
        convertToParamMap({ environment: 'test' }),
      );
      expect(options.scopeCurrent()).toBe(false);
      finish({ refresh: true, action: 'archive' });
      await pending;
      expect(harness.router.navigateByUrl).not.toHaveBeenCalled();
      expect(harness.service['deleteCard']).not.toHaveBeenCalled();
    });
    it.each(['project', 'environment', 'card route'] as const)(
      'rejects the old card immediately after %s changes before effects',
      async (kind) => {
        await create({
          params: { cardId: 'customer' },
          query: { environment: 'prod' },
          service: { getCard: vi.fn(() => of(saved)) },
        });
        if (kind === 'project')
          harness.project.next({
            ref: { ...demoRef, projectId: 'another-project' },
          });
        if (kind === 'environment')
          harness.route.queryParamMap.next(
            convertToParamMap({ environment: 'test' }),
          );
        if (kind === 'card route')
          harness.route.paramMap.next(
            convertToParamMap({ cardId: 'another-card' }),
          );
        await (
          fixture.componentInstance as unknown as {
            manageCard(): Promise<void>;
          }
        ).manageCard();
        expect(manage).not.toHaveBeenCalled();
      },
    );
    it.each(['account', 'agent session'] as const)(
      'requires a card read under the current %s before management',
      async (kind) => {
        const account = new BehaviorSubject({
          status: 'authenticated',
          user: { uid: 'actor-a' },
        });
        const security = signal('session-a');
        await create({
          params: { cardId: 'customer' },
          service: { getCard: vi.fn(() => of(saved)) },
          extraProviders: [
            {
              provide: SneatAuthStateService,
              useValue: { authState: account },
            },
            {
              provide: AgentContextService,
              useValue: { contextFor: () => ({ securityContextId: security }) },
            },
          ],
        });
        if (kind === 'account')
          account.next({ status: 'authenticated', user: { uid: 'actor-b' } });
        else security.set('session-b');
        await (
          fixture.componentInstance as unknown as {
            manageCard(): Promise<void>;
          }
        ).manageCard();
        expect(manage).not.toHaveBeenCalled();
      },
    );
  });

  describe('JSON tab', () => {
    it('shows the card JSON and applies valid edits to the form', async () => {
      await create({
        params: { cardId: 'customer' },
        service: { getCard: vi.fn(() => of(saved)) },
      });
      await openTab('json');
      expect(JSON.parse(json().value).id).toBe('customer');
      const edited = { ...saved, title: 'From JSON' };
      json().value = JSON.stringify(edited);
      json().dispatchEvent(new Event('input'));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(q('#json-error').hidden).toBe(true);
      await openTab('build');
      expect((field('title') as unknown as { value: string }).value).toBe(
        'From JSON',
      );
    });

    it('shows validation errors inline and keeps the last valid card', async () => {
      await create({
        params: { cardId: 'customer' },
        service: { getCard: vi.fn(() => of(saved)) },
      });
      await openTab('json');
      json().value = '{ not json';
      json().dispatchEvent(new Event('input'));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(q('#json-error').hidden).toBe(false);
      expect(json().getAttribute('aria-invalid')).toBe('true');
      expect((save() as never as { disabled: boolean }).disabled).toBe(true);

      json().value = JSON.stringify({ ...saved, surprise: 1 });
      json().dispatchEvent(new Event('input'));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(q('#json-error').textContent).toBeTruthy();
      expect(q('#json-error').hidden).toBe(false);

      await openTab('build');
      expect(allText(el())).toContain('last valid card');
      expect((field('title') as unknown as { value: string }).value).toBe(
        'Customer',
      );
    });

    it('makes the JSON read-only without write access', async () => {
      await create({
        params: { cardId: 'customer' },
        canWrite: false,
        service: { getCard: vi.fn(() => of(saved)) },
      });
      await openTab('json');
      expect(json().readOnly).toBe(true);
    });
  });

  describe('builder', () => {
    const edit = async (apply: (card: ProjectCard) => void) => {
      const card = JSON.parse(json().value) as ProjectCard;
      apply(card);
      json().value = JSON.stringify(card);
      json().dispatchEvent(new Event('input'));
    };

    it('adds an input with a match rule and writes it to the card', async () => {
      await create({ data: { newCard: true } });
      q('[data-action="add-parameter"]').click();
      await fixture.whenStable();
      fixture.detectChanges();
      q('[data-action="add-rule"]').click();
      await fixture.whenStable();
      fixture.detectChanges();
      const column = q('[data-rule-row="0"] [data-field="rule-column"]');
      column.dispatchEvent(
        new CustomEvent('ionInput', { detail: { value: 'CustomerID' } }),
      );
      await fixture.whenStable();
      fixture.detectChanges();
      await openTab('json');
      const card = JSON.parse(json().value) as ProjectCard;
      expect(card.parameters).toEqual([
        {
          id: 'input1',
          type: 'string',
          isRequired: true,
          match: [{ column: 'CustomerID' }],
        },
      ]);
    });

    it('adds and removes tabs and widgets, and keeps one tab', async () => {
      await create({ data: { newCard: true } });
      q('[data-action="add-tab"]').click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(el().querySelectorAll('[data-tab-row]')).toHaveLength(2);
      q('[data-tab-row="1"] [data-action="add-fields"]').click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(
        el().querySelectorAll('[data-tab-row="1"] [data-widget-row]'),
      ).toHaveLength(2);
      q(
        '[data-tab-row="1"] [data-widget-row="1"] [data-action="remove-widget"]',
      ).click();
      q('[data-tab-row="1"] [data-action="remove-tab"]').click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(el().querySelectorAll('[data-tab-row]')).toHaveLength(1);
      expect(
        (q('[data-action="remove-tab"]') as never as { disabled: boolean })
          .disabled,
      ).toBe(true);
    });

    it('edits the text widget markdown', async () => {
      await create({ data: { newCard: true } });
      const markdown = q('[data-field="markdown"]');
      markdown.dispatchEvent(
        new CustomEvent('ionInput', { detail: { value: 'Hi {{customerId}}' } }),
      );
      await fixture.whenStable();
      fixture.detectChanges();
      await openTab('json');
      const card = JSON.parse(json().value) as ProjectCard;
      const tabs = (
        (card.widget as { data: unknown }).data as {
          tabs: { widgets: { data: { markdown: string } }[] }[];
        }
      ).tabs;
      expect(tabs[0].widgets[0].data.markdown).toBe('Hi {{customerId}}');
    });

    it('offers to convert a card whose content is not tabs', async () => {
      await create({ data: { newCard: true } });
      await openTab('json');
      await edit((c) => {
        c.widget = { name: 'text', data: { markdown: 'single' } };
      });
      await fixture.whenStable();
      await openTab('build');
      expect(allText(el())).toContain('single text');
      q('[data-action="convert"]').click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(el().querySelectorAll('[data-tab-row]')).toHaveLength(1);
      expect(qn('[data-field="markdown"]')).not.toBeNull();
    });

    it('moves legacy single-widget tabs into widgets on edit', async () => {
      await create({ data: { newCard: true } });
      await openTab('json');
      await edit((c) => {
        c.widget = {
          name: 'tabs',
          data: {
            tabs: [
              {
                title: 'Legacy',
                widget: { name: 'text', data: { markdown: 'old' } },
              },
            ],
          },
        };
      });
      await openTab('build');
      expect(el().querySelectorAll('[data-widget-row]')).toHaveLength(1);
      q('[data-action="add-text"]').click();
      await fixture.whenStable();
      await openTab('json');
      const tab = (
        (JSON.parse(json().value) as ProjectCard).widget as { data: unknown }
      ).data as { tabs: Record<string, unknown>[] };
      expect(tab.tabs[0]['widget']).toBeUndefined();
      expect(tab.tabs[0]['widgets']).toHaveLength(2);
    });
  });

  describe('preview', () => {
    it.each(['boolean', 'bit'])(
      'labels valid required %s null defaults as not supplied and retains the actual required gate',
      async (type) => {
        TestBed.overrideComponent(ProjectCardViewComponent, {
          remove: {
            imports: [BoardCardComponent, ParameterLookupButtonComponent],
          },
          add: { imports: [BoardRendererStub, PreviewLookupStub] },
        });
        const card: ProjectCard = {
          ...saved,
          parameters: [
            { id: 'required', type, isRequired: true, defaultValue: null },
          ],
        };
        expect(validBoardParameterDefinitions(card.parameters)).toBe(true);
        await create({
          canWrite: false,
          params: { cardId: saved.id },
          service: { getCard: vi.fn(() => of(card)) },
          imports: [
            CardParametersEditorComponent,
            CardWidgetEditorComponent,
            ProjectCardViewComponent,
          ],
        });
        await settleTimers();
        const select = await rendered('ion-select[data-preview="required"]');
        const view = fixture.debugElement.query(
          By.directive(ProjectCardViewComponent),
        ).componentInstance as ProjectCardViewComponent;
        expect(
          select
            .querySelector('ion-select-option[value=""]')
            ?.textContent?.trim(),
        ).toBe('Not supplied');
        expect(view.missing().map((p) => p.id)).toEqual(['required']);
        expect(
          fixture.debugElement.query(By.directive(BoardRendererStub)),
        ).toBeNull();
        select.dispatchEvent(new Event('pointerdown'));
        select.dispatchEvent(
          new CustomEvent('ionChange', { detail: { value: 'false' } }),
        );
        await fixture.whenStable();
        expect(view.parameterValues()['required']).toBe(false);
        expect(view.missing()).toEqual([]);
        expect(
          fixture.debugElement.query(By.directive(BoardRendererStub)),
        ).not.toBeNull();
      },
    );
    it.each(['boolean', 'bit'])(
      'accepts typed %s choices on the actual unsaved new-card route without a saved route ID',
      async (type) => {
        TestBed.overrideComponent(ProjectCardViewComponent, {
          remove: {
            imports: [BoardCardComponent, ParameterLookupButtonComponent],
          },
          add: { imports: [BoardRendererStub, PreviewLookupStub] },
        });
        await create({
          data: { newCard: true },
          params: {},
          imports: [
            CardParametersEditorComponent,
            CardWidgetEditorComponent,
            ProjectCardViewComponent,
          ],
        });
        field('id').dispatchEvent(
          new CustomEvent('ionInput', { detail: { value: 'unsaved-preview' } }),
        );
        await fixture.whenStable();
        const draft: ProjectCard = {
          ...saved,
          id: 'unsaved-preview',
          parameters: [
            {
              id: 'required',
              title: 'Required choice',
              type,
              isRequired: true,
            },
          ],
        };
        (
          fixture.componentInstance as unknown as { onJson(text: string): void }
        ).onJson(JSON.stringify(draft));
        await settleTimers();
        expect(fixture.componentInstance.isNew).toBe(true);
        expect(
          (
            harness.route.paramMap.value as { get(name: string): string | null }
          ).get('cardId'),
        ).toBeNull();
        // The preview follows the draft after a debounce; under full-suite load
        // one settleTimers() pass is not always enough, so wait for it.
        const previewView = () =>
          fixture.debugElement.query(By.directive(ProjectCardViewComponent))
            .componentInstance as ProjectCardViewComponent;
        await vi.waitFor(() => {
          fixture.detectChanges();
          expect(previewView().card().id).toBe('unsaved-preview');
        });
        const view = previewView();
        const renderer = () =>
          fixture.debugElement.query(By.directive(BoardRendererStub));
        expect(renderer()).toBeNull();
        for (const value of ['false', 'true', '']) {
          const select = await rendered('ion-select[data-preview="required"]');
          select.dispatchEvent(new Event('pointerdown'));
          select.dispatchEvent(
            new CustomEvent('ionChange', { detail: { value } }),
          );
          await fixture.whenStable();
          if (value === '') {
            expect(view.parameterValues()).not.toHaveProperty('required');
            expect(renderer()).toBeNull();
          } else {
            expect(view.parameterValues()['required']).toBe(value === 'true');
            expect(renderer()).not.toBeNull();
          }
        }
      },
    );
    it.each([
      'draft',
      'parameter',
      'route',
      'actor',
      'credential',
      'ref',
      'visit',
      'node',
    ])(
      'refuses a new-card Boolean overlay after its %s origin changes',
      async (change) => {
        TestBed.overrideComponent(ProjectCardViewComponent, {
          remove: {
            imports: [BoardCardComponent, ParameterLookupButtonComponent],
          },
          add: { imports: [BoardRendererStub, PreviewLookupStub] },
        });
        const auth = new BehaviorSubject({
          status: 'authenticated',
          user: { uid: 'alice' },
        });
        await create({
          data: { newCard: true },
          params: {},
          imports: [
            CardParametersEditorComponent,
            CardWidgetEditorComponent,
            ProjectCardViewComponent,
          ],
          extraProviders: [
            { provide: SneatAuthStateService, useValue: { authState: auth } },
          ],
        });
        field('id').dispatchEvent(
          new CustomEvent('ionInput', { detail: { value: 'unsaved-preview' } }),
        );
        await fixture.whenStable();
        const draft: ProjectCard = {
          ...saved,
          id: 'unsaved-preview',
          parameters: [{ id: 'required', type: 'boolean', isRequired: true }],
        };
        const owner = fixture.componentInstance as unknown as {
          onJson(text: string): void;
          ionViewWillLeave(): void;
          ionViewWillEnter(): void;
        };
        owner.onJson(JSON.stringify(draft));
        await settleTimers();
        const view = fixture.debugElement.query(
          By.directive(ProjectCardViewComponent),
        ).componentInstance as ProjectCardViewComponent;
        const select = await rendered('ion-select[data-preview="required"]');
        select.dispatchEvent(new Event('pointerdown'));
        if (change === 'draft')
          owner.onJson(
            JSON.stringify({ ...draft, title: 'Replacement draft' }),
          );
        else if (change === 'parameter')
          owner.onJson(
            JSON.stringify({
              ...draft,
              parameters: [
                { id: 'required', type: 'string', isRequired: true },
              ],
            }),
          );
        else if (change === 'route')
          harness.route.paramMap.next(convertToParamMap({ cardId: 'another' }));
        else if (change === 'actor' || change === 'credential')
          auth.next({
            status: 'authenticated',
            user: { uid: change === 'actor' ? 'bob' : 'alice' },
          });
        else if (change === 'ref')
          harness.project.next({ ref: { ...demoRef, projectId: 'other' } });
        else if (change === 'visit') {
          owner.ionViewWillLeave();
          owner.ionViewWillEnter();
        } else select.remove();
        await fixture.whenStable();
        if (change !== 'node') expect(select.isConnected).toBe(false);
        const currentSelect = el().querySelector(
          'ion-select[data-preview="required"]',
        ) as (HTMLElement & { value: unknown }) | null;
        if (currentSelect) {
          expect(currentSelect).not.toBe(select);
          expect(currentSelect.value).toBe('');
        }
        (select as HTMLElement & { value: unknown }).value = 'false';
        select.dispatchEvent(
          new CustomEvent('ionChange', { detail: { value: 'false' } }),
        );
        await fixture.whenStable();
        expect(view.parameterValues()).not.toHaveProperty('required');
        if (currentSelect) expect(currentSelect.value).toBe('');
      },
    );
    it.each(['boolean', 'bit'])(
      'keeps one typed tri-state owner for %s and preserves false, defaults and missing values',
      async (type) => {
        TestBed.overrideComponent(ProjectCardViewComponent, {
          remove: {
            imports: [BoardCardComponent, ParameterLookupButtonComponent],
          },
          add: { imports: [BoardRendererStub, PreviewLookupStub] },
        });
        const card: ProjectCard = {
          ...saved,
          parameters: [
            {
              id: 'required',
              title: 'Required choice',
              type,
              isRequired: true,
            },
            { id: 'optional', title: 'Optional choice', type },
            {
              id: 'defaultTrue',
              title: 'Default yes',
              type,
              isRequired: true,
              defaultValue: type === 'bit' ? 1 : true,
            },
            {
              id: 'defaultFalse',
              title: 'Default no',
              type,
              isRequired: true,
              defaultValue: type === 'bit' ? 0 : false,
            },
          ],
        };
        const loaded = new BehaviorSubject(card);
        await create({
          canWrite: false,
          params: { cardId: 'customer' },
          service: { getCard: vi.fn(() => loaded) },
          imports: [
            CardParametersEditorComponent,
            CardWidgetEditorComponent,
            ProjectCardViewComponent,
          ],
        });
        await settleTimers();
        const view = fixture.debugElement.query(
          By.directive(ProjectCardViewComponent),
        ).componentInstance as ProjectCardViewComponent;
        const renderer = () =>
          fixture.debugElement.query(By.directive(BoardRendererStub));
        const choose = async (id: string, value: string) => {
          const node = q(`[data-preview="${id}"]`);
          node.tabIndex = 0;
          node.focus();
          expect(document.activeElement).toBe(node);
          node.dispatchEvent(new Event('pointerdown'));
          q(`[data-preview="${id}"]`).dispatchEvent(
            new CustomEvent('ionChange', { detail: { value } }),
          );
          await fixture.whenStable();
          fixture.detectChanges();
          expect(q(`[data-preview="${id}"]`)).toBe(node);
          expect(document.activeElement).toBe(node);
        };
        for (const id of [
          'required',
          'optional',
          'defaultTrue',
          'defaultFalse',
        ]) {
          expect(
            el().querySelectorAll(`ion-select[data-preview="${id}"]`),
          ).toHaveLength(1);
          expect(
            Array.from(
              q(`[data-preview="${id}"]`).querySelectorAll('ion-select-option'),
            ).map((e) => e.getAttribute('value')),
          ).toEqual(['', 'true', 'false']);
        }
        for (const [id, label] of [
          ['required', 'Not supplied'],
          ['defaultTrue', `Use default: ${type === 'bit' ? '1' : 'true'}`],
          ['defaultFalse', `Use default: ${type === 'bit' ? '0' : 'false'}`],
        ]) {
          expect(
            q(
              `[data-preview="${id}"] ion-select-option[value=""]`,
            ).textContent?.trim(),
          ).toBe(label);
        }
        expect(qn('form[aria-label="Card inputs"]')).toBeNull();
        expect(renderer()).toBeNull();
        expect(view.parameterValues()).toEqual({});
        expect(view.context().parameters?.['defaultTrue']?.value).toBe(
          type === 'bit' ? 1 : true,
        );
        expect(view.context().parameters?.['defaultFalse']?.value).toBe(
          type === 'bit' ? 0 : false,
        );
        await choose('required', 'false');
        expect(view.parameterValues()).toEqual({ required: false });
        expect(renderer()).not.toBeNull();
        await choose('required', 'true');
        expect(view.parameterValues()['required']).toBe(true);
        await choose('defaultTrue', 'false');
        expect(view.context().parameters?.['defaultTrue']?.value).toBe(false);
        await choose('defaultTrue', '');
        expect(view.parameterValues()).not.toHaveProperty('defaultTrue');
        expect(view.context().parameters?.['defaultTrue']?.value).toBe(
          type === 'bit' ? 1 : true,
        );
        await choose('optional', 'false');
        expect(view.parameterValues()['optional']).toBe(false);
        await choose('optional', '');
        expect(view.parameterValues()).not.toHaveProperty('optional');
        await choose('required', 'garbage');
        expect(view.parameterValues()['required']).toBe(true);
        expect(renderer()).not.toBeNull();
        // A legacy invalid draft must never be coerced to an implicit false.
        (
          fixture.componentInstance as unknown as {
            setPreviewText(id: string, value: string): void;
          }
        ).setPreviewText('required', 'garbage');
        await fixture.whenStable();
        fixture.detectChanges();
        expect(view.parameterValues()).not.toHaveProperty('required');
        expect(renderer()).toBeNull();
        expect(
          (q('[data-preview="required"]') as unknown as { errorText: string })
            .errorText,
        ).toBe('Choose Yes, No, or Not supplied.');
        await choose('required', 'false');
        await openTab('preview');
        await openTab('build');
        q('[data-action="refresh"]').dispatchEvent(new Event('click'));
        await fixture.whenStable();
        fixture.detectChanges();
        expect(view.parameterValues()['required']).toBe(false);
        await choose('required', '');
        expect(view.parameterValues()).not.toHaveProperty('required');
        expect(renderer()).toBeNull();
        const oldNode = q(
          'ion-select[data-preview="required"]',
        ) as HTMLElement & { value: unknown };
        oldNode.dispatchEvent(new Event('pointerdown'));
        loaded.next(card); // Same object and parameter references: load generation still invalidates the overlay.
        await settleTimers();
        const freshNode = q(
          'ion-select[data-preview="required"]',
        ) as HTMLElement & { value: unknown };
        expect(oldNode.isConnected).toBe(false);
        expect(freshNode).not.toBe(oldNode);
        expect(freshNode.value).toBe('');
        oldNode.value = 'false';
        oldNode.dispatchEvent(
          new CustomEvent('ionChange', { detail: { value: 'false' } }),
        );
        await fixture.whenStable();
        expect(freshNode.value).toBe('');
        expect(view.parameterValues()).not.toHaveProperty('required');
      },
    );
    it('has one preview input owner and keeps the real required-value guard through edits and clearing', async () => {
      TestBed.overrideComponent(ProjectCardViewComponent, {
        remove: {
          imports: [BoardCardComponent, ParameterLookupButtonComponent],
        },
        add: { imports: [BoardRendererStub, PreviewLookupStub] },
      });
      const card: ProjectCard = {
        ...saved,
        parameters: [
          {
            id: 'customerId',
            title: 'Customer ID',
            type: 'string',
            isRequired: true,
          },
          { id: 'note', title: 'Note', type: 'string' },
          { id: 'row', title: 'Record', type: 'record', isRequired: true },
        ],
      };
      await create({
        canWrite: false,
        params: { cardId: 'customer' },
        service: { getCard: vi.fn(() => of(card)) },
        imports: [
          CardParametersEditorComponent,
          CardWidgetEditorComponent,
          ProjectCardViewComponent,
        ],
      });
      await settleTimers();
      const view = fixture.debugElement.query(
        By.directive(ProjectCardViewComponent),
      ).componentInstance as ProjectCardViewComponent;
      expect(
        el().querySelectorAll(
          '[role="group"][aria-label="Try the card with a value"]',
        ),
      ).toHaveLength(1);
      for (const id of ['customerId', 'note', 'row']) {
        expect(el().querySelectorAll(`[data-preview="${id}"]`)).toHaveLength(1);
        expect(qn(`[data-parameter="${id}"]`)).toBeNull();
      }
      expect(qn('form[aria-label="Card inputs"]')).toBeNull();
      expect(allText(el())).toContain('Enter required inputs above');
      expect(
        fixture.debugElement.query(By.directive(BoardRendererStub)),
      ).toBeNull();
      const enter = async (id: string, value: string) => {
        q(`[data-preview="${id}"]`).dispatchEvent(
          new CustomEvent('ionInput', { detail: { value } }),
        );
        await fixture.whenStable();
        fixture.detectChanges();
      };
      await enter('note', 'keep this');
      await enter('customerId', 'ALFKI');
      await enter('row', '{oops');
      expect(view.parameterValues()).toEqual({
        customerId: 'ALFKI',
        note: 'keep this',
      });
      expect(
        (q('[data-preview="row"]') as unknown as { errorText: string })
          .errorText,
      ).toBe('Enter valid JSON.');
      expect(
        fixture.debugElement.query(By.directive(BoardRendererStub)),
      ).toBeNull();
      await enter('row', '{"Name":"Ann"}');
      expect(view.parameterValues()).toEqual({
        customerId: 'ALFKI',
        note: 'keep this',
        row: { Name: 'Ann' },
      });
      expect(
        fixture.debugElement.query(By.directive(BoardRendererStub)),
      ).not.toBeNull();
      expect(
        (q('[data-preview="customerId"]') as unknown as { label: string })
          .label,
      ).toBe('Customer ID');
      await openTab('preview');
      await openTab('build');
      expect(
        (q('[data-preview="note"]') as unknown as { value: string }).value,
      ).toBe('keep this');
      expect(
        (q('[data-preview="row"]') as unknown as { value: string }).value,
      ).toBe('{"Name":"Ann"}');
      q('[data-action="refresh"]').dispatchEvent(new Event('click'));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(view.parameterValues()['note']).toBe('keep this');
      await enter('customerId', '');
      expect(
        fixture.debugElement.query(By.directive(BoardRendererStub)),
      ).toBeNull();
      expect(qn('form[aria-label="Card inputs"]')).toBeNull();
      expect(el().querySelectorAll('[data-preview="customerId"]')).toHaveLength(
        1,
      );
    });
    it("shows the values filled in the card's own input form in the preview inputs", async () => {
      await create({
        params: { cardId: 'customer' },
        service: { getCard: vi.fn(() => of(saved)) },
      });
      await settleTimers();
      const view = fixture.debugElement.query(By.directive(CardViewStub))
        .componentInstance as CardViewStub;
      view.parameterValuesChange.emit({ customerId: 'ALFKI' });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(
        (q('[data-preview="customerId"]') as never as { value: string }).value,
      ).toBe('ALFKI');
      expect(q('.view').textContent).toContain('{"customerId":"ALFKI"}');
    });

    it('renders the card through the shared card view with the values typed into its inputs', async () => {
      await create({
        params: { cardId: 'customer' },
        service: { getCard: vi.fn(() => of(saved)) },
      });
      await settleTimers();
      expect(qn('.view')?.textContent).toContain('view customer');
      const input = q('[data-preview="customerId"]');
      input.dispatchEvent(
        new CustomEvent('ionInput', { detail: { value: 'ALFKI' } }),
      );
      await fixture.whenStable();
      fixture.detectChanges();
      expect(qn('.view')?.textContent).toContain('{"customerId":"ALFKI"}');
    });

    it('asks for valid JSON in record inputs and does not pass broken values', async () => {
      const withRecord: ProjectCard = {
        ...saved,
        parameters: [{ id: 'row', type: 'record' }],
      };
      await create({
        params: { cardId: 'customer' },
        service: { getCard: vi.fn(() => of(withRecord)) },
      });
      await settleTimers();
      const input = q('[data-preview="row"]');
      input.dispatchEvent(
        new CustomEvent('ionInput', { detail: { value: '{"Name":"Ann"}' } }),
      );
      await fixture.whenStable();
      fixture.detectChanges();
      expect(qn('.view')?.textContent).toContain('{"row":{"Name":"Ann"}}');
      input.dispatchEvent(
        new CustomEvent('ionInput', { detail: { value: '{oops' } }),
      );
      await fixture.whenStable();
      fixture.detectChanges();
      expect(qn('.view')?.textContent).toContain('{}');
      expect((input as never as { errorText: string }).errorText).toBe(
        'Enter valid JSON.',
      );
    });

    it('previews a read-only card loaded after the first render, also when entering the page re-reads the same card', async () => {
      const load = new Subject<ProjectCard>();
      await create({
        params: { cardId: 'customer' },
        canWrite: false,
        canDelete: false,
        service: { getCard: vi.fn(() => load) },
      });
      load.next(saved);
      await fixture.whenStable();
      // Ionic calls ionViewWillEnter on entry: the card is read again and arrives as the same object
      fixture.componentInstance.ionViewWillEnter();
      await fixture.whenStable();
      load.next(saved);
      await new Promise((r) => setTimeout(r, 380));
      await fixture.whenStable();
      expect(q('.view')?.textContent).toContain('view customer');
      expect(allText(el())).not.toContain('Fix the problem');
    });

    it('waits for the card to be valid before previewing', async () => {
      await create({ data: { newCard: true } });
      await settleTimers();
      expect(qn('.view')).not.toBeNull();
      await type('title', '');
      await settleTimers();
      expect(qn('.view')).toBeNull();
      expect(allText(el())).toContain('Fix the problem');
    });
  });
});
