import { Injectable, signal } from '@angular/core';

/** The Overview video panel: the film and stage list, a one-line bar, or absent (journey REQ video-panel). */
export type ProjectIntroPanelState = 'expanded' | 'collapsed' | 'hidden';

/** One device-local key for every project (journey REQ video-panel-state). */
export const PROJECT_INTRO_PANEL_STORAGE_KEY = 'datatug.projectIntroPanel';

function isState(value: unknown): value is ProjectIntroPanelState {
  return value === 'expanded' || value === 'collapsed' || value === 'hidden';
}

function readStored(): ProjectIntroPanelState {
  try {
    const value = globalThis.localStorage?.getItem(
      PROJECT_INTRO_PANEL_STORAGE_KEY,
    );
    return isState(value) ? value : 'expanded';
  } catch {
    return 'expanded'; // storage blocked: the panel renders Expanded
  }
}

/**
 * The panel state, stored on this device in `localStorage`. Every read and write is wrapped, so blocked storage
 * leaves the panel Expanded and never throws. Root-provided: the Overview panel and the project menu's
 * "Show getting started" item share it, and a change applies at once in both.
 */
@Injectable({ providedIn: 'root' })
export class ProjectIntroPanelStateService {
  private readonly current = signal<ProjectIntroPanelState>(readStored());
  readonly state = this.current.asReadonly();

  set(state: ProjectIntroPanelState): void {
    this.current.set(state);
    try {
      globalThis.localStorage?.setItem(PROJECT_INTRO_PANEL_STORAGE_KEY, state);
    } catch {
      // storage blocked: the change still applies for this page's lifetime
    }
  }
}
