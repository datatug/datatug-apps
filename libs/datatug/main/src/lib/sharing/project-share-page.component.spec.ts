import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import { ProjectSharePageComponent } from './project-share-page.component';
import { ProjectSharingService } from './project-sharing.service';

describe('ProjectSharePageComponent', () => {
  const params = new BehaviorSubject(
    convertToParamMap({
      spaceId: 'space_1',
      storeId: 'firestore',
      projectId: 'project_1',
    }),
  );
  const summary = vi.fn();
  const projectAccess = vi.fn(() => new Subject());

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      imports: [ProjectSharePageComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: params,
            queryParamMap: of(convertToParamMap({})),
            snapshot: { queryParamMap: convertToParamMap({}) },
          },
        },
        { provide: ProjectQueryApiService, useValue: { summary } },
        { provide: ProjectSharingService, useValue: { projectAccess } },
        {
          provide: SneatAuthStateService,
          useValue: { authState: of({ status: 'notAuthenticated' }) },
        },
      ],
    });
  });

  it('titles the page with the project title once the summary answers, and reads access for the route project', async () => {
    const answer = new Subject<{ title: string }>();
    summary.mockReturnValueOnce(answer);
    const fixture = TestBed.createComponent(ProjectSharePageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('ion-title')?.textContent).toContain(
      'Share project',
    );
    expect(projectAccess).toHaveBeenCalledWith({
      storeId: 'firestore',
      projectId: 'project_1',
      spaceID: 'space_1',
    });

    answer.next({ title: 'My first project' });
    await fixture.whenStable();
    expect(root.querySelector('ion-title')?.textContent).toContain(
      'Share My first project',
    );
    fixture.destroy();
  });

  it('keeps the generic title when the summary read fails', async () => {
    summary.mockReturnValueOnce(throwError(() => new Error('denied')));
    const fixture = TestBed.createComponent(ProjectSharePageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('ion-title')
        ?.textContent,
    ).toContain('Share project');
  });
});
