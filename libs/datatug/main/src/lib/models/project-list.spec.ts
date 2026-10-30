import { describe, expect, it } from 'vitest';
import { uniqueProjectsByRef, withCurrentProjectFirst } from './project-list';

const space = { storeId: 'firestore', spaceID: 's1', projectId: 'p1' };

describe('project lists by ref', () => {
  it('keeps each project once, the first occurrence winning', () => {
    const items = [
      { id: 's1_p1', ref: space },
      { id: 'p1', ref: { ...space } },
      { id: 'p1', ref: { storeId: 'firestore', projectId: 'p1' } },
    ];
    expect(
      uniqueProjectsByRef(items, (item) => item.ref).map((item) => item.id),
    ).toEqual(['s1_p1', 'p1']);
  });

  it('puts the open project first without listing it twice', () => {
    const current = { id: 'open', ref: space };
    const choices = [
      { id: 'other', ref: { storeId: 'firestore', projectId: 'x' } },
      { id: 's1_p1', ref: { ...space } },
    ];
    expect(
      withCurrentProjectFirst(current, choices).map((choice) => choice.id),
    ).toEqual(['open', 'other']);
  });
});
