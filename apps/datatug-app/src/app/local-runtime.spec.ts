import { afterEach, describe, expect, it } from 'vitest';
import {
  agentBaseUrlOfPath,
  explicitAgentOriginOfPath,
} from './agent-base-url';
import { loopbackAgentOrigin } from './agent-access/agent-link-code';
import {
  apiVersionSatisfies,
  isLocalAgentOrigin,
  localAgentBaseUrl,
  localApiMismatch,
  LocalRuntime,
  readLocalRuntime,
  REQUIRED_LOCAL_API,
  resetLocalRuntimeForTests,
} from './local-runtime';

function docWith(content: string | null): Pick<Document, 'querySelector'> {
  return {
    querySelector: () =>
      content === null
        ? null
        : ({ getAttribute: () => content } as unknown as Element),
  };
}

const local: LocalRuntime = {
  mode: 'local',
  agentPath: '/datatug',
  localApi: '1.0',
  cliVersion: '0.146.0',
  webUiVersion: '0.1.0',
};

afterEach(() => resetLocalRuntimeForTests());

describe('readLocalRuntime', () => {
  it('reads the tag the CLI injects', () => {
    expect(
      readLocalRuntime(
        docWith(
          '{"mode":"local","agentPath":"/datatug","localApi":"1.0","cliVersion":"0.146.0","webUiVersion":"0.1.0","telemetry":false}',
        ),
      ),
    ).toEqual(local);
  });

  it.each([
    ['no tag', null],
    ['not JSON', '{'],
    ['not an object', '"local"'],
    ['null', 'null'],
    ['other mode', '{"mode":"cloud","agentPath":"/datatug","localApi":"1.0"}'],
    [
      'agent path elsewhere',
      '{"mode":"local","agentPath":"https://evil.example","localApi":"1.0"}',
    ],
    [
      'agent path not absolute',
      '{"mode":"local","agentPath":"datatug","localApi":"1.0"}',
    ],
    ['no API version', '{"mode":"local","agentPath":"/datatug"}'],
  ])('treats %s as not local', (_, content) => {
    expect(readLocalRuntime(docWith(content))).toBeUndefined();
  });

  it('drops non-string optional fields', () => {
    expect(
      readLocalRuntime(
        docWith(
          '{"mode":"local","agentPath":"/datatug","localApi":"1.0","cliVersion":1}',
        ),
      ),
    ).toEqual({ mode: 'local', agentPath: '/datatug', localApi: '1.0' });
  });
});

describe('apiVersionSatisfies', () => {
  it.each([
    ['>=1.0 <2', '1.0', true],
    ['>=1.0 <2', '1.7', true],
    ['>=1.0 <2', '2.0', false],
    ['>=1.2', '1.1', false],
    ['>1.2', '1.2', false],
    ['<=1.2', '1.2', true],
    ['=1', '1.0', true],
    ['=1.1', '1.0', false],
    ['', '1.0', false],
    ['1.0', '1.0', false],
    ['>=x', '1.0', false],
    ['>=1.0', 'one', false],
    ['>=1.0', '01.0', false],
  ])('%s with %s is %s', (range, version, want) => {
    expect(apiVersionSatisfies(range, version)).toBe(want);
  });

  it('this build declares a range it can read', () => {
    expect(apiVersionSatisfies(REQUIRED_LOCAL_API, '1.0')).toBe(true);
  });
});

describe('localApiMismatch', () => {
  it('is nothing on datatug.app or with a matching CLI', () => {
    expect(localApiMismatch(undefined)).toBeUndefined();
    expect(localApiMismatch(local)).toBeUndefined();
  });

  it('names both versions and the fix', () => {
    const msg = localApiMismatch({ ...local, localApi: '2.0' });
    expect(msg).toContain('0.1.0');
    expect(msg).toContain('0.146.0');
    expect(msg).toContain('datatug web-ui list');
    expect(
      localApiMismatch({
        mode: 'local',
        agentPath: '/datatug',
        localApi: '9.0',
      }),
    ).toContain('serves 9.0');
  });
});

describe('local mode addressing', () => {
  it('is off without the tag', () => {
    resetLocalRuntimeForTests();
    expect(localAgentBaseUrl()).toBeUndefined();
    expect(isLocalAgentOrigin(location.origin)).toBe(false);
  });

  it('uses the serving origin as the default agent and trusts only it', () => {
    resetLocalRuntimeForTests(local);
    expect(localAgentBaseUrl()).toBe(`${location.origin}/datatug`);
    expect(agentBaseUrlOfPath('/')).toBe(`${location.origin}/datatug`);
    expect(agentBaseUrlOfPath('/project/github.com/a/b')).toBe('about:blank');
    expect(isLocalAgentOrigin(location.origin)).toBe(true);
    expect(isLocalAgentOrigin('http://evil.example')).toBe(false);
    expect(loopbackAgentOrigin(`${location.origin}/datatug/ping`)).toBe(
      location.origin,
    );
    expect(
      loopbackAgentOrigin('http://evil.localhost:8989/datatug/ping'),
    ).toBeUndefined();
    const own = `http-${location.host}`;
    expect(explicitAgentOriginOfPath(`/store/${own}/project/p`)).toBe(
      location.origin,
    );
  });
});
