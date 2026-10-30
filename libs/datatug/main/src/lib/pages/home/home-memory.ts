/**
 * What the Home page remembers about the signed-in user between visits, so the "My projects" list can
 * reserve its final height (skeleton rows) while the user's record is still loading, instead of
 * growing when it arrives. A per-device convenience only: storage may be missing or blocked.
 *
 * The count belongs to a user: it is stored as `{uid, count}` and only read back for that user. The
 * app clears it at sign-out and account switch (`apps/datatug-app/src/home-memory-forget.ts`, which
 * duplicates `HOME_PROJECT_MEMORY_KEY` because the app must not import this lazy library).
 */
export const HOME_PROJECT_MEMORY_KEY = 'datatug.home.projectMemory';
const MAX_SKELETON_ROWS = 8;

interface ProjectMemory {
  readonly uid: string;
  readonly count: number;
}

function readMemory(): ProjectMemory | undefined {
  try {
    const raw = localStorage.getItem(HOME_PROJECT_MEMORY_KEY);
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const { uid, count } = parsed as Partial<ProjectMemory>;
    if (typeof uid !== 'string' || !uid) return undefined; // no owner: ignore
    if (typeof count !== 'number' || !Number.isInteger(count) || count <= 0) {
      return undefined;
    }
    return { uid, count: Math.min(count, MAX_SKELETON_ROWS) };
  } catch {
    return undefined;
  }
}

/**
 * The number of projects the user had at the last completed load; 0 when unknown.
 * With a `uid` (the signed-in user) a count remembered for anyone else is ignored. Without one (auth
 * still deciding) the last remembered user's count is used: it is cleared at sign-out, so it can only
 * be a returning user's.
 */
export function rememberedProjectCount(uid?: string): number {
  const memory = readMemory();
  if (!memory) return 0;
  return uid === undefined || memory.uid === uid ? memory.count : 0;
}

/**
 * Remember the user's project count after a completed load. A count of 0 is not stored: the user
 * service reports 0 when it could not read the user's document, and a failed read must not wipe a
 * good value (a stale count just shows a few skeleton rows once, until sign-out).
 */
export function rememberProjectCount(uid: string, count: number): void {
  if (!uid || count <= 0) return;
  try {
    localStorage.setItem(
      HOME_PROJECT_MEMORY_KEY,
      JSON.stringify({ uid, count }),
    );
  } catch {
    // storage unavailable: the page just shows its usual loading row
  }
}

/** Forget what was remembered (signed out). */
export function forgetProjectCount(): void {
  try {
    localStorage.removeItem(HOME_PROJECT_MEMORY_KEY);
  } catch {
    // nothing kept there
  }
}
