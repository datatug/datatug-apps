import { TestBed } from '@angular/core/testing';
import { NavigationStart, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { NewProjectService } from './new-project.service';
import { CopyToCloudButtonComponent } from './copy-to-cloud-button.component';
const resolve = vi.hoisted(() => vi.fn());
vi.mock('./github-project-copy-source', () => ({
  resolveDemoProjectCopySource: resolve,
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
async function harness() {
  const events = new Subject<NavigationStart>(),
    navigate = vi.fn();
  TestBed.configureTestingModule({
    imports: [CopyToCloudButtonComponent],
    providers: [{ provide: Router, useValue: { events } }],
  }).overrideComponent(CopyToCloudButtonComponent, {
    set: {
      providers: [
        {
          provide: NewProjectService,
          useValue: { navigateToNewProjectPage: navigate },
        },
      ],
    },
  });
  const fixture = TestBed.createComponent(CopyToCloudButtonComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, component: fixture.componentInstance, events, navigate };
}
describe('demo to Cloud entry', () => {
  it('resolves immutable source before opening the Cloud create form', async () => {
    resolve.mockResolvedValueOnce(source);
    const h = await harness();
    await h.component.copy();
    expect(h.navigate).toHaveBeenCalledWith(
      'cloud',
      undefined,
      undefined,
      source,
    );
  });
  it('keeps a retryable error without navigating when the source could not be pinned', async () => {
    resolve.mockRejectedValueOnce(new Error('unavailable'));
    const h = await harness();
    await h.component.copy();
    expect(h.navigate).not.toHaveBeenCalled();
    expect(h.component.error()).toContain('could not be verified');
    expect(h.component.busy()).toBe(false);
  });
  it('drops late source resolution after navigation or component dismissal', async () => {
    let complete!: (source: unknown) => void;
    resolve.mockReturnValueOnce(
      new Promise((done) => {
        complete = done;
      }),
    );
    const h = await harness(),
      pending = h.component.copy();
    h.events.next(new NavigationStart(1, '/elsewhere'));
    h.fixture.destroy();
    complete(source);
    await pending;
    expect(h.navigate).not.toHaveBeenCalled();
  });
});
