import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IProjectRef } from '../core/project-context';
import { ProjectShareActionComponent } from './project-share-action.component';

describe('ProjectShareActionComponent', () => {
  const render = async (ref: IProjectRef | undefined) => {
    TestBed.configureTestingModule({
      imports: [ProjectShareActionComponent],
      providers: [provideRouter([])],
    });
    const fixture = TestBed.createComponent(ProjectShareActionComponent);
    fixture.componentRef.setInput('projectRef', ref);
    fixture.detectChanges();
    await fixture.whenStable();
    return (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="overview-share"]',
    );
  };

  it('links a Space project to its share page', async () => {
    const button = await render({
      storeId: 'firestore',
      spaceID: 'space_1',
      projectId: 'project_1',
    });
    expect(button?.getAttribute('href')).toBe(
      '/space/space_1/store/firestore/project/project_1/share',
    );
  });

  it('is absent for any other project', async () => {
    expect(
      await render({ storeId: 'github.com', projectId: 'o/r' }),
    ).toBeNull();
  });
});
