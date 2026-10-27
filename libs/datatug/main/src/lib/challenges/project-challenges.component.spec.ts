import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { ProjectChallengesComponent } from './project-challenges.component';
import { ChallengeCatalogService, type ChallengeCatalogEntry } from './challenge-catalog.service';

it('renders the current project challenges and ignores an obsolete response', async () => {
  const first = new Subject<{ entries: readonly ChallengeCatalogEntry[]; error?: string }>();
  const second = new Subject<{ entries: readonly ChallengeCatalogEntry[]; error?: string }>();
  const list = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
  await TestBed.configureTestingModule({ imports: [ProjectChallengesComponent], providers: [{ provide: ChallengeCatalogService, useValue: { list } }] }).compileComponents();
  const fixture = TestBed.createComponent(ProjectChallengesComponent);
  fixture.componentRef.setInput('projectRef', { storeId: 'github.com', projectId: 'first' });
  fixture.detectChanges();
  fixture.componentRef.setInput('projectRef', { storeId: 'github.com', projectId: 'second' });
  fixture.detectChanges();
  first.next({ entries: [], error: 'old error' });
  second.next({ entries: [{ challengeId: 'current', revision: 1, commit: 'a'.repeat(40), href: '/challenge/current' }] });
  await fixture.whenStable();
  fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('current');
  expect(fixture.nativeElement.textContent).not.toContain('old error');
  fixture.destroy();
});
