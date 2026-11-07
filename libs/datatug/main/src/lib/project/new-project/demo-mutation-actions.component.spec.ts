import { readFileSync } from 'node:fs';
import {
  Component,
  contentChild,
  forwardRef,
  input,
  output,
  TemplateRef,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NavigationStart, Router } from '@angular/router';
import {
  IonButton,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonPopover,
} from '@ionic/angular';
import { ErrorLogger } from '@sneat/core';
import { DEMO_PROJECT_REF, projectUrl } from '@datatug/project-address';
import { of, Subject } from 'rxjs';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import { isReadOnlyDemoProject } from '../../services/project/project-mutation-policy';
import { ProjectMutationService } from '../../services/project/project-mutation.service';
import { DemoMutationActionsComponent } from './demo-mutation-actions.component';
import { CopyToCloudButtonComponent } from './copy-to-cloud-button.component';

const resolveSource = vi.hoisted(() => vi.fn());
vi.mock('./github-project-copy-source', () => ({
  resolveDemoProjectCopySource: resolveSource,
}));
const source = {
  kind: 'github-project',
  repositoryID: 12,
  owner: 'datatug',
  name: 'datatug-demo-project',
  folder: 'demo-project-1',
  branch: 'main',
  commit: 'a'.repeat(40),
  tree: 'b'.repeat(40),
};

// Render the actual popup content deterministically; native overlay focus is a browser concern.
@Component({
  selector: 'sneat-test-popup',
  imports: [NgTemplateOutlet],
  providers: [
    { provide: IonPopover, useExisting: forwardRef(() => PopupContent) },
  ],
  template:
    '@if (isOpen()) { <ng-container [ngTemplateOutlet]="content() ?? null" /> }',
})
class PopupContent {
  readonly isOpen = input(false);
  readonly event = input<Event>();
  readonly didDismiss = output<void>();
  readonly content = contentChild(TemplateRef);
  readonly dismiss = vi.fn(async () => {
    this.didDismiss.emit();
    return true;
  });
}

function popupTemplate(): string {
  const source = readFileSync(
    'libs/datatug/main/src/lib/project/new-project/demo-mutation-actions.component.ts',
    'utf8',
  );
  const template = source.match(/template: `([\s\S]*?)`,/);
  if (!template)
    throw new Error('The actual demo actions template is required.');
  return template[1].replaceAll('ion-popover', 'sneat-test-popup');
}

const savedQueryUrl = `${projectUrl(DEMO_PROJECT_REF, ['query', 'q'])}?id=q&editor=text`;

async function harness(copy = true, demo = true, url = savedQueryUrl) {
  const events = new Subject<NavigationStart>();
  const navigate = vi.fn(async () => true);
  const mutations = {
    isDemo: vi.fn(isReadOnlyDemoProject),
    allow: vi.fn(async () => false),
  };
  TestBed.configureTestingModule({
    imports: [DemoMutationActionsComponent],
    providers: [
      {
        provide: Router,
        useValue: { events, url, navigate },
      },
      {
        provide: ErrorLogger,
        useValue: { logErrorHandler: vi.fn(() => vi.fn()) },
      },
      {
        provide: DatatugNavContextService,
        useValue: { currentProject: of(undefined) },
      },
      { provide: ProjectMutationService, useValue: mutations },
    ],
  }).overrideComponent(DemoMutationActionsComponent, {
    set: {
      template: popupTemplate(),
      imports: [
        IonButton,
        IonIcon,
        IonItem,
        IonLabel,
        IonList,
        PopupContent,
        CopyToCloudButtonComponent,
      ],
    },
  });
  const fixture = TestBed.createComponent(DemoMutationActionsComponent);
  fixture.componentRef.setInput(
    'projectRef',
    demo ? DEMO_PROJECT_REF : { storeId: 'local', projectId: 'mine' },
  );
  fixture.componentRef.setInput('primary', '');
  fixture.componentRef.setInput('edit', 'Edit query');
  fixture.componentRef.setInput('remove', 'Delete query');
  if (copy && 'copyToCloud' in fixture.componentInstance)
    fixture.componentRef.setInput('copyToCloud', true);
  fixture.detectChanges();
  await fixture.whenStable();
  const popup = () =>
    fixture.debugElement.query(By.directive(PopupContent))
      ?.componentInstance as PopupContent | undefined;
  async function open() {
    const trigger = fixture.debugElement.query(By.directive(IonButton));
    if (!trigger) throw new Error('Expected the rendered demo menu trigger.');
    trigger.nativeElement.click();
    await fixture.whenStable();
  }
  return { fixture, events, navigate, mutations, popup, open };
}

beforeEach(() => {
  resolveSource.mockReset();
});

it('offers one real Cloud-copy entry and carries the verified source intent before closing on navigation', async () => {
  let done!: (value: typeof source) => void;
  resolveSource.mockReturnValueOnce(
    new Promise((resolve) => {
      done = resolve;
    }),
  );
  const h = await harness();
  await h.open();
  expect(h.fixture.nativeElement.textContent).toContain(
    'Make my own cloud copy',
  );
  expect(h.fixture.nativeElement.textContent).not.toMatch(
    /Edit query|Delete query/,
  );
  expect(
    h.fixture.debugElement.queryAll(By.directive(CopyToCloudButtonComponent)),
  ).toHaveLength(1);
  h.fixture.nativeElement
    .querySelector('[data-testid="project-copy-cloud"]')
    .click();
  await h.fixture.whenStable();
  expect(resolveSource).toHaveBeenCalledOnce();
  expect(h.navigate).not.toHaveBeenCalled();
  expect(h.popup()?.dismiss).not.toHaveBeenCalled();
  expect(h.fixture.nativeElement.textContent).toContain('Verifying source');
  done(source);
  await h.fixture.whenStable();
  expect(h.navigate).toHaveBeenCalledWith(['/new-project'], {
    queryParams: {
      store: 'cloud',
      source: JSON.stringify(source),
      returnUrl: savedQueryUrl,
    },
  });
  h.events.next(new NavigationStart(1, '/new-project'));
  await h.fixture.whenStable();
  expect(h.popup()?.dismiss).toHaveBeenCalledOnce();
  expect(
    h.fixture.debugElement.query(By.directive(CopyToCloudButtonComponent)),
  ).toBeNull();
  expect(h.mutations.allow).not.toHaveBeenCalled();
});

it('keeps a failed source lookup visible and retryable without authorizing a mutation', async () => {
  resolveSource
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce(source);
  const h = await harness();
  await h.open();
  h.fixture.nativeElement
    .querySelector('[data-testid="project-copy-cloud"]')
    .click();
  await h.fixture.whenStable();
  expect(
    h.fixture.nativeElement.querySelector('[role="alert"]').textContent,
  ).toContain('could not be verified');
  expect(h.navigate).not.toHaveBeenCalled();
  expect(h.popup()?.dismiss).not.toHaveBeenCalled();
  h.fixture.nativeElement
    .querySelector('[data-testid="project-copy-cloud"]')
    .click();
  await h.fixture.whenStable();
  expect(h.navigate).toHaveBeenCalledOnce();
  expect(h.mutations.allow).not.toHaveBeenCalled();
});

it('closes opted-in content on unrelated navigation and refuses its late source result', async () => {
  let done!: (value: typeof source) => void;
  resolveSource.mockReturnValueOnce(
    new Promise((resolve) => {
      done = resolve;
    }),
  );
  const h = await harness();
  await h.open();
  h.fixture.nativeElement
    .querySelector('[data-testid="project-copy-cloud"]')
    .click();
  await h.fixture.whenStable();
  h.events.next(new NavigationStart(1, '/elsewhere'));
  await h.fixture.whenStable();
  done(source);
  await h.fixture.whenStable();
  expect(h.navigate).not.toHaveBeenCalled();
  expect(h.mutations.allow).not.toHaveBeenCalled();
  expect(
    h.fixture.debugElement.query(By.directive(CopyToCloudButtonComponent)),
  ).toBeNull();
});

it('keeps the menu hidden for non-demo projects even when opted in', async () => {
  const h = await harness(true, false);
  expect(h.fixture.nativeElement.querySelector('ion-button')).toBeNull();
  expect(
    h.fixture.debugElement.query(By.directive(CopyToCloudButtonComponent)),
  ).toBeNull();
  expect(resolveSource).not.toHaveBeenCalled();
});

it('preserves the default legacy caller labels and mutation handoff', async () => {
  const h = await harness(false);
  await h.open();
  expect(h.fixture.nativeElement.textContent).toContain('Edit query');
  expect(h.fixture.nativeElement.textContent).toContain('Delete query');
  expect(
    h.fixture.debugElement.query(By.directive(CopyToCloudButtonComponent)),
  ).toBeNull();
  h.events.next(new NavigationStart(1, '/elsewhere'));
  await h.fixture.whenStable();
  expect(h.popup()?.dismiss).not.toHaveBeenCalled();
  h.fixture.nativeElement.querySelector('ion-item').click();
  await h.fixture.whenStable();
  expect(h.mutations.allow).toHaveBeenCalledWith(
    DEMO_PROJECT_REF,
    'Edit query',
  );
});

it('keeps refusing an invalid synthetic query return route', async () => {
  resolveSource.mockResolvedValueOnce(source);
  const h = await harness(true, true, '/project/demo/query/q');
  await h.open();
  h.fixture.nativeElement
    .querySelector('[data-testid="project-copy-cloud"]')
    .click();
  await h.fixture.whenStable();
  expect(h.navigate).toHaveBeenCalledWith(['/new-project'], {
    queryParams: {
      store: 'cloud',
      source: JSON.stringify(source),
      returnUrl: '/',
    },
  });
  expect(h.mutations.allow).not.toHaveBeenCalled();
});
