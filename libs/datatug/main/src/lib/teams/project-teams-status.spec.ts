import { projectTeamsStatus } from './project-teams-section.component';

const signedOut = { status: 'notAuthenticated' } as Parameters<
  typeof projectTeamsStatus
>[0];

describe('projectTeamsStatus', () => {
  it('says a local agent project cannot have teams, also when signed out', () => {
    expect(
      projectTeamsStatus(signedOut, {
        storeId: 'http-localhost:8989',
        projectId: 'p1',
      }),
    ).toBe('unsupported');
  });

  it('asks a signed-out viewer of a cloud project to sign in', () => {
    expect(
      projectTeamsStatus(signedOut, {
        storeId: 'firestore',
        spaceID: 'space1',
        projectId: 'p1',
      }),
    ).toBe('signed-out');
  });
});
