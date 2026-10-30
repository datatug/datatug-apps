/**
 * The DataTug join link is `/join/group?id=<inviteID>&project=<projectID>#pin=<pin>`. The sign-in round trip keeps
 * only the path and query, so the page keeps `project` and `pin` in `sessionStorage`, keyed by invite id, until the
 * join completes (first-cloud-project-journey REQ share-with-a-friend, AC join-sign-in-keeps-invite).
 */
export interface StoredJoinInvite {
  readonly project: string;
  readonly pin: string;
}

const PREFIX = 'datatug.join.';
const ID = /^[A-Za-z0-9_-]{1,128}$/;

export function isJoinId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}

/** The pin in a `#pin=<pin>` fragment, or undefined. */
export function pinFromFragment(
  fragment: string | null | undefined,
): string | undefined {
  if (!fragment) return undefined;
  const pin = new URLSearchParams(fragment.replace(/^#/, '')).get('pin');
  return pin && /^[A-Za-z0-9_-]{1,64}$/.test(pin) ? pin : undefined;
}

export function rememberJoinInvite(
  inviteID: string,
  invite: StoredJoinInvite,
): void {
  try {
    globalThis.sessionStorage?.setItem(
      PREFIX + inviteID,
      JSON.stringify(invite),
    );
  } catch {
    // storage blocked: the link itself still carries the invite
  }
}

export function recallJoinInvite(
  inviteID: string,
): StoredJoinInvite | undefined {
  try {
    const raw = globalThis.sessionStorage?.getItem(PREFIX + inviteID);
    if (!raw) return undefined;
    const value = JSON.parse(raw) as Partial<StoredJoinInvite>;
    return isJoinId(value.project) &&
      typeof value.pin === 'string' &&
      pinFromFragment(`pin=${value.pin}`)
      ? { project: value.project, pin: value.pin }
      : undefined;
  } catch {
    return undefined;
  }
}

export function forgetJoinInvite(inviteID: string): void {
  try {
    globalThis.sessionStorage?.removeItem(PREFIX + inviteID);
  } catch {
    // storage blocked: nothing was kept
  }
}
