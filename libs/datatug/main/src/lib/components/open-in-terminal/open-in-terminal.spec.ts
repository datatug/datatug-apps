import { describe, expect, it } from 'vitest';
import {
  detectTerminalShell,
  installedCliCommand,
  projectPageAddress,
  quoteForPowerShell,
  quoteForSh,
  runCliCommand,
} from './open-in-terminal';

describe('projectPageAddress', () => {
  it('writes a GitHub project page on https://datatug.app', () => {
    expect(
      projectPageAddress(
        '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/queries',
      ),
    ).toBe(
      'https://datatug.app/project/github.com/datatug/datatug-demo-project/demo-project-1/-/queries',
    );
  });

  it('writes the canonical spelling and keeps only the ref of the query', () => {
    expect(
      projectPageAddress(
        '/project/github.com/DataTug/Repo.git/-/boards?ref=dev&x=1#tab=queries',
      ),
    ).toBe(
      'https://datatug.app/project/github.com/datatug/repo/boards?ref=dev',
    );
  });

  it('writes a legacy store project (local or agent) and a Space project', () => {
    expect(projectPageAddress('/store/agent-local/project/p1/queries')).toBe(
      'https://datatug.app/store/agent-local/project/p1/queries',
    );
    expect(
      projectPageAddress('/space/s1/store/firestore/project/p1/overview'),
    ).toBe('https://datatug.app/space/s1/store/firestore/project/p1/overview');
  });

  it('is undefined for a page that is not a project page', () => {
    expect(projectPageAddress('/')).toBeUndefined();
    expect(projectPageAddress('/settings')).toBeUndefined();
    expect(projectPageAddress('/store/github.com')).toBeUndefined();
  });
});

describe('shell quoting', () => {
  it('quotes for sh, escaping a single quote', () => {
    expect(quoteForSh('https://datatug.app/a')).toBe("'https://datatug.app/a'");
    expect(quoteForSh("it's")).toBe("'it'\\''s'");
  });

  it('quotes for PowerShell, doubling straight and typographic single quotes', () => {
    expect(quoteForPowerShell("it's")).toBe("'it''s'");
    expect(quoteForPowerShell('a’b')).toBe("'a’’b'");
  });

  it('writes the run and installed commands with --deep-link', () => {
    const a = 'https://datatug.app/store/x/project/y';
    expect(runCliCommand('unix', a)).toBe(
      `curl -fsSL https://datatug.app/run-cli | sh -s -- ui --deep-link '${a}'`,
    );
    expect(runCliCommand('windows', a)).toBe(
      `& ([scriptblock]::Create((irm https://datatug.app/run-cli.ps1))) ui --deep-link '${a}'`,
    );
    expect(installedCliCommand('unix', "x'y")).toBe(
      "datatug ui --deep-link 'x'\\''y'",
    );
    expect(installedCliCommand('windows', "x'y")).toBe(
      "datatug ui --deep-link 'x''y'",
    );
  });
});

describe('detectTerminalShell', () => {
  it('picks Windows from userAgentData or the user agent', () => {
    expect(
      detectTerminalShell({ userAgentData: { platform: 'Windows' } }),
    ).toBe('windows');
    expect(
      detectTerminalShell({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      }),
    ).toBe('windows');
  });

  it('picks macOS / Linux everywhere else', () => {
    expect(detectTerminalShell({ userAgentData: { platform: 'macOS' } })).toBe(
      'unix',
    );
    expect(
      detectTerminalShell({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      }),
    ).toBe('unix');
    expect(
      detectTerminalShell({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }),
    ).toBe('unix');
    expect(detectTerminalShell(undefined)).toBe('unix');
  });
});
