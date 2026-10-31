import { detectiveRoutesOpen, projectKindOf } from './project-kind';

const space = { storeId: 'firestore', spaceID: 'sp1', projectId: 'p1' };
const summary = { id: 'p1', title: 'P', access: 'private' as const };

describe('projectKindOf', () => {
  it('reads the kind from the summary only', () => {
    expect(projectKindOf(undefined)).toBe('pending');
    expect(projectKindOf({})).toBe('pending');
    expect(projectKindOf({ summaryFailed: true })).toBe('failed');
    expect(projectKindOf({ summary })).toBe('detective');
    expect(projectKindOf({ summary: { ...summary, dedicatedSpace: true } })).toBe(
      'cloud',
    );
  });
});

describe('detectiveRoutesOpen', () => {
  it('is closed on a DataTug Cloud project and until a Space project summary has said which kind it is', () => {
    expect(detectiveRoutesOpen(undefined)).toBe(false);
    expect(detectiveRoutesOpen({ ref: space })).toBe(false);
    expect(detectiveRoutesOpen({ ref: space, summaryFailed: true })).toBe(false);
    expect(
      detectiveRoutesOpen({
        ref: space,
        summary: { ...summary, dedicatedSpace: true },
      }),
    ).toBe(false);
  });

  it('is open on a Detective/Shipping project (a Space project whose summary lacks dedicatedSpace)', () => {
    expect(detectiveRoutesOpen({ ref: space, summary })).toBe(true);
  });

  it('leaves local-agent and GitHub projects unchanged, whatever their summary', () => {
    expect(
      detectiveRoutesOpen({ ref: { storeId: 'localhost:8989', projectId: 'p' } }),
    ).toBe(true);
    expect(
      detectiveRoutesOpen({
        ref: { storeId: 'github.com', projectId: 'o/r', projectApi: 'cloud' },
      }),
    ).toBe(true);
  });
});
