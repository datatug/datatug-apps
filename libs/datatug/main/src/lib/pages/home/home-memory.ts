/**
 * What the Home page remembers about the signed-in user between visits, so the "My projects" list can
 * reserve its final height (skeleton rows) while the user's record is still loading, instead of
 * growing when it arrives. A per-device convenience only: storage may be missing or blocked.
 */
const PROJECT_COUNT_KEY = 'datatug.home.projectCount';
const MAX_SKELETON_ROWS = 8;

/** The number of projects the signed-in user had at the last completed load; 0 when unknown. */
export function rememberedProjectCount(): number {
  try {
    const n = Number(localStorage.getItem(PROJECT_COUNT_KEY));
    return Number.isInteger(n) && n > 0 ? Math.min(n, MAX_SKELETON_ROWS) : 0;
  } catch {
    return 0;
  }
}

/** Remember the count after a completed load; `undefined` forgets it (signed out). */
export function rememberProjectCount(count: number | undefined): void {
  try {
    if (count === undefined || count <= 0) {
      localStorage.removeItem(PROJECT_COUNT_KEY);
    } else {
      localStorage.setItem(PROJECT_COUNT_KEY, String(count));
    }
  } catch {
    // storage unavailable: the page just shows its usual loading row
  }
}
