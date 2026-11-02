import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ModalController } from '@ionic/angular';
import { AddDbServerComponent } from './add-db-server.component';
import { DbServerService } from '../../../services/unsorted/db-server.service';
import { ProjectContextService } from '../../../services/project/project-context.service';
import { ProjectMutationService } from '../../../services/project/project-mutation.service';
import { IProjectRef } from '../../../core/project-context';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';

describe('Database server creator is honestly unavailable until a safe create contract is wired', () => {
  const local: IProjectRef = { storeId: 'localhost:8989', projectId: 'p' };
  let current: { current?: IProjectRef };
  let add: ReturnType<typeof vi.fn>;
  let dismiss: ReturnType<typeof vi.fn>;
  let mutations: {
    isDemo: ReturnType<typeof vi.fn>;
    fork: ReturnType<typeof vi.fn>;
  };
  beforeEach(() => {
    current = { current: local };
    add = vi.fn();
    dismiss = vi.fn().mockResolvedValue(true);
    mutations = {
      isDemo: vi.fn(() => false),
      fork: vi.fn().mockResolvedValue(undefined),
    };
    TestBed.configureTestingModule({
      imports: [AddDbServerComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideMockErrorLogger(),
        { provide: ProjectContextService, useValue: current },
        { provide: ProjectMutationService, useValue: mutations },
        { provide: ModalController, useValue: { dismiss } },
        { provide: DbServerService, useValue: { addDbServer: add } },
      ],
    });
  });
  afterEach(() => TestBed.inject(HttpTestingController).verify());
  it.each([
    undefined,
    local,
    { ...local, branch: 'main' },
    { ...local, branch: 'main', projectApi: 'local' as const },
    { storeId: 'firestore', projectId: 'p' },
    { storeId: 'firestore', projectId: 'p', spaceID: 'space' },
    {
      storeId: 'github.com',
      projectId: 'r@o@folder',
      branch: 'main',
      projectApi: 'cloud' as const,
    },
  ])(
    'never dispatches a mutation even for a stale submit at %o',
    async (ref) => {
      current.current = ref;
      const fixture = TestBed.createComponent(AddDbServerComponent);
      fixture.detectChanges();
      const page = fixture.componentInstance;
      expect(page.readonlyConnection()).toBe(true);
      const element = fixture.nativeElement as HTMLElement;
      expect(
        element.querySelector('[data-testid="server-create-unavailable"]')
          ?.textContent,
      ).toContain('creation is not available');
      expect(element.querySelector('ion-input,ion-select')).toBeNull();
      expect(element.textContent).not.toContain('Choose a local project');
      expect(element.textContent).not.toContain('Add to project');
      // After the page has rendered, a stale imperative submit remains safe and
      // publishes a signal-backed explanation without an extra detectChanges().
      page.submit();
      await fixture.whenStable();
      expect(element.querySelector('[role="alert"]')?.textContent).toContain(
        'creation is not available',
      );
      expect(add).not.toHaveBeenCalled();
      TestBed.inject(HttpTestingController).expectNone(() => true);
    },
  );
  it('keeps closing available without submitting or changing the project', async () => {
    const fixture = TestBed.createComponent(AddDbServerComponent);
    fixture.detectChanges();
    fixture.componentInstance.close();
    await fixture.whenStable();
    expect(dismiss).toHaveBeenCalledOnce();
    expect(add).not.toHaveBeenCalled();
    expect(current.current).toBe(local);
  });
  it('opens existing repository files without guessing a default branch or an unverified mutation URL', () => {
    current.current = { storeId: 'github.com', projectId: 'repo@owner@folder' };
    const page =
      TestBed.createComponent(AddDbServerComponent).componentInstance;
    expect(page.repositoryHref()).toBe('https://github.com/owner/repo');
    page.projectRef = { ...current.current, branch: 'feature/test' };
    expect(page.repositoryHref()).toBe(
      'https://github.com/owner/repo/tree/feature%2Ftest/folder',
    );
    expect(add).not.toHaveBeenCalled();
  });
  it('explains that copying the demo does not enable this missing creator', async () => {
    mutations.isDemo.mockReturnValue(true);
    const fixture = TestBed.createComponent(AddDbServerComponent);
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent;
    expect(text).toContain('including for a copied project');
    fixture.componentInstance.submit();
    await fixture.whenStable();
    expect(add).not.toHaveBeenCalled();
    expect(mutations.fork).not.toHaveBeenCalled();
  });
});
