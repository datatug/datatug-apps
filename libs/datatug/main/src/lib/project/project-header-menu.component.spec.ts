import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ToastController } from '@ionic/angular';
import { IProjectRef } from '../core/project-context';
import { ProjectHeaderMenuComponent } from './project-header-menu.component';

const spaceRef: IProjectRef = {
  storeId: 'firestore',
  spaceID: 'space1',
  projectId: 'proj1',
};
const githubRef: IProjectRef = {
  storeId: 'github.com',
  projectId: 'datatug-demo-project@datatug@demo-project-1',
};

describe('ProjectHeaderMenuComponent', () => {
  const toast = { present: vi.fn(() => Promise.resolve()) };
  const create = (ref: IProjectRef | undefined) => {
    TestBed.configureTestingModule({
      imports: [ProjectHeaderMenuComponent],
      providers: [
        provideRouter([]),
        {
          provide: ToastController,
          useValue: { create: vi.fn(() => Promise.resolve(toast)) },
        },
      ],
    });
    const fixture = TestBed.createComponent(ProjectHeaderMenuComponent);
    fixture.componentRef.setInput('projectRef', ref);
    fixture.detectChanges();
    return {
      fixture,
      menu: fixture.componentInstance as unknown as {
        shareHref(): { toString(): string } | undefined;
        settingsHref(): { toString(): string } | undefined;
        copyLink(): Promise<void>;
      },
    };
  };

  it('renders nothing until there is a project', () => {
    const { fixture } = create(undefined);
    expect(
      fixture.nativeElement.querySelector('[data-testid="project-actions"]'),
    ).toBeNull();
  });

  it('offers Share and Settings for a Space project', () => {
    const { fixture, menu } = create(spaceRef);
    const button = fixture.nativeElement.querySelector(
      '[data-testid="project-actions"]',
    ) as HTMLElement;
    expect(button.getAttribute('aria-label')).toBe('Project menu');
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(menu.shareHref()?.toString()).toBe(
      '/space/space1/store/firestore/project/proj1/share',
    );
    expect(menu.settingsHref()?.toString()).toBe(
      '/space/space1/store/firestore/project/proj1/settings',
    );
  });

  it('offers Settings but no Share for a GitHub project', () => {
    const { menu } = create(githubRef);
    expect(menu.shareHref()).toBeUndefined();
    expect(menu.settingsHref()?.toString()).toMatch(/\/settings$/);
  });

  it('scrolls the shown page to its Open in terminal card', () => {
    const page = document.createElement('div');
    page.className = 'ion-page';
    page.innerHTML =
      '<sneat-datatug-open-in-terminal><ion-card></ion-card></sneat-datatug-open-in-terminal>';
    document.body.appendChild(page);
    const card = page.querySelector('ion-card') as HTMLElement;
    const scrollIntoView = vi.fn();
    card.scrollIntoView = scrollIntoView;
    const { menu } = create(githubRef);
    (menu as unknown as { showTerminal(): void }).showTerminal();
    expect(scrollIntoView).toHaveBeenCalledWith({
      behavior: 'smooth',
      block: 'start',
    });
    page.remove();
  });

  it('copies the page address and says so', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { menu } = create(spaceRef);
    await menu.copyLink();
    expect(writeText).toHaveBeenCalledWith(location.href);
    expect(toast.present).toHaveBeenCalled();
  });
});
