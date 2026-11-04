// "Open in terminal": the commands that open the current datatug.app page in the DataTug CLI's terminal UI. Pure: no
// Angular, no I/O, so every rule here is unit-tested on its own.

import { parseProjectUrl } from '@datatug/project-address';

/** The one public origin a pasted command names, whatever host (localhost, a preview) the app runs on. */
export const DATATUG_APP_ORIGIN = 'https://datatug.app';

/** What the run-cli script does, for a visitor who wants to read it before running it. */
export const RUN_CLI_INFO_URL = 'https://datatug.app/run-cli';

export type TerminalShell = 'unix' | 'windows';

export const TERMINAL_SHELLS: readonly TerminalShell[] = ['unix', 'windows'];

/** Where the visitor's own choice of tab is kept. */
export const TERMINAL_SHELL_STORAGE_KEY = 'datatug.openInTerminal.shell';

/**
 * The portable address of a project page for `datatug ui --deep-link`, or `undefined` when `url` (a router URL: path,
 * query, fragment) is not a project page. The path is the project's one canonical spelling; a GitHub project keeps
 * only its `?ref=` (it names which project it is); page state (other query parameters, the fragment) is left out.
 */
export function projectPageAddress(url: string): string | undefined {
  const parts = parseProjectUrl(url);
  if (!parts.ok) return undefined;
  // A GitHub project's canonical path already carries its `?ref=` when it is not the default branch.
  return DATATUG_APP_ORIGIN + parts.canonicalPath;
}

/** One argument for a POSIX shell: single-quoted, each `'` written `'\''`. */
export function quoteForSh(value: string): string {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

/**
 * One argument for PowerShell: single-quoted, each quote doubled. PowerShell also reads the typographic single quotes
 * (U+2018 to U+201B) as quotes, so they are doubled too.
 */
export function quoteForPowerShell(value: string): string {
  return "'" + value.replace(/['‘’‚‛]/g, '$&$&') + "'";
}

/** The command that installs or updates the CLI if needed, then opens `address` in its terminal UI. */
export function runCliCommand(shell: TerminalShell, address: string): string {
  return shell === 'windows'
    ? `& ([scriptblock]::Create((irm https://datatug.app/run-cli.ps1))) ui --deep-link ${quoteForPowerShell(address)}`
    : `curl -fsSL https://datatug.app/run-cli | sh -s -- ui --deep-link ${quoteForSh(address)}`;
}

/** The same, for a terminal where the CLI is already installed. */
export function installedCliCommand(
  shell: TerminalShell,
  address: string,
): string {
  const quoted =
    shell === 'windows' ? quoteForPowerShell(address) : quoteForSh(address);
  return `datatug ui --deep-link ${quoted}`;
}

interface NavigatorLike {
  readonly userAgent?: string;
  readonly userAgentData?: { readonly platform?: string };
}

/** The tab for the visitor's browser: Windows on Windows, macOS / Linux everywhere else. */
export function detectTerminalShell(
  nav: NavigatorLike | undefined,
): TerminalShell {
  const platform = nav?.userAgentData?.platform || nav?.userAgent || '';
  return /windows|win32|win64/i.test(platform) ? 'windows' : 'unix';
}

export function isTerminalShell(value: unknown): value is TerminalShell {
  return value === 'unix' || value === 'windows';
}
