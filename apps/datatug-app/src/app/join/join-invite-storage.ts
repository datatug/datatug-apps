/**
 * The DataTug join link is `/join/group?id=<inviteID>&project=<projectID>#pin=<pin>`. The sign-in round trip keeps
 * only the path and query, and the email sign-in link opens in a new tab, so the page keeps `project` and `pin` in
 * `localStorage` (shared by every tab of this browser, unlike `sessionStorage`), keyed by invite id
 * (first-cloud-project-journey REQ share-with-a-friend, AC join-sign-in-keeps-invite). A record lasts until the join
 * completes or the invite proves dead. Past `MAX_AGE_MS` from its first save it is never read again, and it is removed
 * at the next app start (`sweepExpiredJoinInvites`); no code runs on a device where the app is never opened again.
 * The pin stays on this device and is never put in a query.
 */
export interface StoredJoinInvite {
  readonly project: string;
  readonly pin: string;
}

const PREFIX = 'datatug.join.';
const ID = /^[A-Za-z0-9_-]{1,128}$/;
/** Long enough to find the sign-in mail later that day. Past it the pin is never read, and goes at the next app start. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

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

interface StoredRecord extends StoredJoinInvite {
  readonly savedAt: number;
}

function isLive(record: Partial<StoredRecord>): boolean {
  const age = Date.now() - Number(record.savedAt);
  return Number.isFinite(age) && age >= 0 && age < MAX_AGE_MS;
}

/** Removes the records of invites that were started and never finished. */
function forgetExpired(storage: Storage): void {
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    let live = false;
    try {
      live = isLive(JSON.parse(storage.getItem(key) ?? '{}'));
    } catch {
      // unreadable: treated as expired
    }
    if (!live) storage.removeItem(key);
  }
}

/** At app start: a friend who never comes back to a join page must not keep a pin past its age. */
export function sweepExpiredJoinInvites(): void {
  try {
    const storage = globalThis.localStorage;
    if (storage) forgetExpired(storage);
  } catch {
    // storage blocked: nothing was kept
  }
}

/** The age runs from the first save: reopening the page must not extend it. A different pin is a new invite link. */
function savedAtOf(storage: Storage, key: string, invite: StoredJoinInvite) {
  const raw = storage.getItem(key);
  if (raw) {
    const stored = JSON.parse(raw) as Partial<StoredRecord>;
    if (
      stored.pin === invite.pin &&
      stored.project === invite.project &&
      typeof stored.savedAt === 'number'
    )
      return stored.savedAt;
  }
  return Date.now();
}

export function rememberJoinInvite(
  inviteID: string,
  invite: StoredJoinInvite,
): void {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return;
    forgetExpired(storage);
    const key = PREFIX + inviteID;
    const record: StoredRecord = {
      ...invite,
      savedAt: savedAtOf(storage, key, invite),
    };
    storage.setItem(key, JSON.stringify(record));
  } catch {
    // storage blocked: the link itself still carries the invite
  }
}

export function recallJoinInvite(
  inviteID: string,
): StoredJoinInvite | undefined {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return undefined;
    forgetExpired(storage);
    const raw = storage.getItem(PREFIX + inviteID);
    if (!raw) return undefined;
    const value = JSON.parse(raw) as Partial<StoredRecord>;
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
    globalThis.localStorage?.removeItem(PREFIX + inviteID);
  } catch {
    // storage blocked: nothing was kept
  }
}
