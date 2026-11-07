import { sessionLifecycleObject } from './session-lifecycle-identity';
import { ContextCapabilities, ContextSession } from './session-context-contract';

const namespace = '9e67a64b9652474ed2e3cdb96336e7615d01fb30e1b532aa34ff66afac697b76';
const ref = {storeId: 'http-localhost:8989', projectId: 'shop'};
const operationScope = {storage: 'local', project: 'shop', databaseId: 'ops', projectId: 'shop', namespaceId: namespace};
const capabilities: ContextCapabilities = {schemaVersion: 1, actorId: 'alice', databaseId: 'ops', projectId: 'shop', actions: [], environments: [],
  operationScope};
const session = {id: 'session_1', owner: 'alice', databaseId: 'ops', projectId: 'shop'} as ContextSession;

describe('session lifecycle physical identity', () => {
  it('matches the owning namespace/session contract without replacing it with a raw ID', () => {
    expect(sessionLifecycleObject(ref, capabilities, session)).toEqual({kind: 'session', id: `${namespace}/session_1`});
    const other = {...capabilities, operationScope: {...operationScope, namespaceId: 'a'.repeat(64)}};
    expect(sessionLifecycleObject(ref, other, session)?.id).not.toBe(sessionLifecycleObject(ref, capabilities, session)?.id);
  });
  it.each([undefined, 'namespace', 'a'.repeat(63), 'A'.repeat(64), '../namespace'])('refuses an absent or malformed namespace %s', namespaceId => {
    const caps = {...capabilities, operationScope: namespaceId ? {...operationScope, namespaceId} : undefined};
    expect(sessionLifecycleObject(ref, caps, session)).toBeUndefined();
  });
  it.each([
    {...session, owner: 'bob'}, {...session, databaseId: 'other'}, {...session, projectId: 'other'}, {...session, id: '../session'},
  ])('refuses foreign or malformed session identity', item => {
    expect(sessionLifecycleObject(ref, capabilities, item)).toBeUndefined();
  });
  it('binds the actual source selector while the namespace retains physical storage identity', () => {
    const shared = {...capabilities, operationScope: {...operationScope, storage: 'firestore', spaceID: 'team'}};
    expect(sessionLifecycleObject({storeId: 'firestore', projectId: 'shop', spaceID: 'team'}, shared, session)?.id).toBe(`${namespace}/session_1`);
    expect(sessionLifecycleObject({storeId: 'firestore', projectId: 'shop', spaceID: 'other'}, shared, session)).toBeUndefined();
    expect(sessionLifecycleObject({...ref, projectId: 'other'}, capabilities, session)).toBeUndefined();
  });
});

it('accepts the attested internal Space of a GitHub session without treating its source as a Cloud project', () => {
  const github = {storeId: 'github.com', projectId: 'repo@owner@datatug', projectApi: 'cloud' as const, branch: 'main'};
  const caps = {...capabilities, projectId: 'internal-project', operationScope: {...operationScope, storage: 'github.com', project: 'repo@owner@datatug', spaceID: 'internal-space', projectId: 'internal-project'}};
  const item = {...session, projectId: 'internal-project'};
  expect(sessionLifecycleObject(github, caps, item)).toEqual({kind: 'session', id: `${namespace}/session_1`});
  expect(sessionLifecycleObject({...github, projectId: 'other@owner@datatug'}, caps, item)).toBeUndefined();
  expect(sessionLifecycleObject(github, {...caps, operationScope: {...caps.operationScope, spaceID: '../foreign'}}, item)).toBeUndefined();
  expect(sessionLifecycleObject(github, caps, {...item, databaseId: 'other'})).toBeUndefined();
  expect(sessionLifecycleObject(github, caps, {...item, owner: 'other'})).toBeUndefined();
});
