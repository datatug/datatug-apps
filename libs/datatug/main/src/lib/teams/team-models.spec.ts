import { businessTeams } from './team-models';

describe('businessTeams', () => {
  it('selects business organization types and excludes personal and project spaces', () => {
    expect(
      businessTeams({
        personal: { title: 'Me', type: 'personal' },
        family: { title: 'Home', type: 'family' },
        project: { title: 'Database', type: 'project' },
        team: { title: 'Engineering', type: 'team' },
        dept: { title: 'Analytics', type: 'department' },
        company: { title: 'Company', type: 'company' },
        educator: { title: 'School', type: 'educator' },
        realtor: { title: 'Agency', type: 'realtor' },
      }),
    ).toEqual([
      { id: 'realtor', title: 'Agency', type: 'realtor' },
      { id: 'dept', title: 'Analytics', type: 'department' },
      { id: 'company', title: 'Company', type: 'company' },
      { id: 'team', title: 'Engineering', type: 'team' },
      { id: 'educator', title: 'School', type: 'educator' },
    ]);
  });

  it('handles an empty membership record', () => {
    expect(businessTeams(undefined)).toEqual([]);
  });
});
