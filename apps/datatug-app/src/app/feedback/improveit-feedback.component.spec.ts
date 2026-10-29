import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PRODUCT_PROFILE, PRODUCT_PROFILES } from '@datatug/product-profiles';
import { ImproveItFeedbackComponent } from '@datatug/product-profiles';

beforeEach(() => {
  const append = document.head.append.bind(document.head);
  vi.spyOn(document.head, 'append').mockImplementation((...nodes) => {
    for (const node of nodes) {
      if (node instanceof HTMLScriptElement) node.type = 'application/json';
    }
    append(...nodes);
  });
});

afterEach(() => {
  TestBed.resetTestingModule();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  delete (window as Window & { ImproveIt?: unknown }).ImproveIt;
  vi.restoreAllMocks();
});

it('repaints asynchronously after load, opens accessibly, and hides on protected SPA routes', async () => {
  vi.spyOn(window, 'location', 'get').mockReturnValue({
    origin: 'https://datatug.app',
  } as Location);
  const widget = { open: vi.fn(), close: vi.fn() };
  Object.assign(window, { ImproveIt: widget });
  TestBed.configureTestingModule({
    imports: [ImproveItFeedbackComponent],
    providers: [
      provideZonelessChangeDetection(),
      { provide: PRODUCT_PROFILE, useValue: PRODUCT_PROFILES.datatug },
    ],
  });
  const fixture = TestBed.createComponent(ImproveItFeedbackComponent);
  fixture.componentRef.setInput('config', PRODUCT_PROFILES.datatug.feedback);
  await fixture.whenStable();
  expect(fixture.nativeElement.querySelector('button')).toBeNull();
  const host = document.createElement('div');
  host.dataset['improveitHost'] = '';
  document.body.append(host);
  const script = document.querySelector<HTMLScriptElement>(
    'script[src="https://improveit.now/widget.js"]',
  );
  expect(script).not.toBeNull();
  script?.dispatchEvent(new Event('load'));
  // No detectChanges call: the async signal write must schedule zoneless rendering.
  await fixture.whenStable();
  const trigger: HTMLButtonElement =
    fixture.nativeElement.querySelector('button');
  expect(trigger.textContent).toContain('Suggest an improvement');
  expect(trigger.type).toBe('button');
  expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
  trigger.click();
  expect(widget.open).toHaveBeenCalledOnce();
  fixture.componentRef.setInput('disabled', true);
  await fixture.whenStable();
  expect(fixture.nativeElement.querySelector('button')).toBeNull();
  expect(host.isConnected).toBe(false);
  fixture.componentRef.setInput('disabled', false);
  await fixture.whenStable();
  expect(fixture.nativeElement.querySelector('button')).not.toBeNull();
  expect(
    document.querySelectorAll('script[src="https://improveit.now/widget.js"]'),
  ).toHaveLength(1);
});

it('renders no inactive button if the script fails', async () => {
  vi.spyOn(window, 'location', 'get').mockReturnValue({
    origin: 'https://datatug.app',
  } as Location);
  TestBed.configureTestingModule({
    imports: [ImproveItFeedbackComponent],
    providers: [
      provideZonelessChangeDetection(),
      { provide: PRODUCT_PROFILE, useValue: PRODUCT_PROFILES.datatug },
    ],
  });
  const fixture = TestBed.createComponent(ImproveItFeedbackComponent);
  fixture.componentRef.setInput('config', PRODUCT_PROFILES.datatug.feedback);
  await fixture.whenStable();
  const script = document.querySelector(
    'script[src="https://improveit.now/widget.js"]',
  );
  expect(script).not.toBeNull();
  script?.dispatchEvent(new Event('error'));
  await fixture.whenStable();
  expect(fixture.nativeElement.querySelector('button')).toBeNull();
});
