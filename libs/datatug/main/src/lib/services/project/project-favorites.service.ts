import { DestroyRef, inject, Injectable, Injector, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SneatAuthStateService } from '@sneat/auth-core';
import { firstValueFrom, Subject, takeUntil } from 'rxjs';
import { IProjectRef } from '../../core/project-context';
import { DatatugApiService } from '../base/datatug-api.service';

export type FavoriteType = 'board' | 'query' | 'card' | 'meaning' | 'database';
export interface ProjectFavorite { readonly type: FavoriteType; readonly id: string; readonly createdAt: string }
export interface FavoriteState {
  readonly status: 'loading' | 'ready' | 'error';
  readonly items: readonly ProjectFavorite[];
  readonly saving?: boolean;
  readonly error?: string;
}
interface FavoriteResponse { readonly items: readonly ProjectFavorite[] }
function project(ref: IProjectRef) {
  return { storeId: ref.storeId, projectId: ref.projectId, spaceID: ref.spaceID || '', projectApi: ref.projectApi || '', branch: ref.branch || '' };
}
function key(ref: IProjectRef): string { return JSON.stringify(project(ref)); }

/** Personal references only. Content access always goes through its owning API. */
@Injectable({ providedIn: 'root' })
export class ProjectFavoritesService {
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly actorChanged = new Subject<void>();
  private readonly states = signal<Record<string, FavoriteState>>({});
  readonly actor = signal<string | undefined>(undefined);
  private generation = 0;
  private sequence = 0;
  private readonly reads = new Map<string, number>();
  constructor() {
    inject(SneatAuthStateService, { optional: true })?.authState.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe(state => {
      const next = state.status === 'authenticated' && !state.user?.isAnonymous ? state.user?.uid : undefined;
      if (next !== this.actor()) {
        this.actorChanged.next();
        this.generation++;
        this.reads.clear();
        this.states.set({});
        this.actor.set(next);
      }
    });
  }
  supported(ref: IProjectRef | undefined): ref is IProjectRef {
    return !!ref && ref.projectApi !== 'local' && ['github', 'github.com', 'firestore'].includes(ref.storeId);
  }
  state(ref: IProjectRef | undefined): FavoriteState | undefined { return ref ? this.states()[key(ref)] : undefined; }
  contains(ref: IProjectRef | undefined, type: FavoriteType, id: string | undefined): boolean {
    return !!id && !!this.state(ref)?.items.some(item => item.type === type && item.id === id);
  }
  load(ref: IProjectRef | undefined, retry = false): void {
    if (!this.actor() || !this.supported(ref)) return;
    const k = key(ref);
    const old = untracked(() => this.states()[k]);
    if (old?.saving || (!retry && old)) return;
    const generation = this.generation;
    const request = ++this.sequence;
    this.reads.set(k, request);
    this.update(k, { status: 'loading', items: old?.items ?? [] });
    this.injector.get(DatatugApiService).post<FavoriteResponse>('datatug/favorites/list', { expectedActor: this.actor(), project: project(ref) }).pipe(takeUntil(this.actorChanged), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => {
        if (generation !== this.generation || this.reads.get(k) !== request) return;
        this.update(k, { status: 'ready', items: response.items });
      },
      error: () => {
        if (generation !== this.generation || this.reads.get(k) !== request) return;
        this.update(k, { status: 'error', items: old?.items ?? [], error: 'Could not load your favorites. Try again.' });
      },
    });
  }
  async set(ref: IProjectRef, type: FavoriteType, id: string, selected: boolean): Promise<boolean> {
    if (!this.actor() || !this.supported(ref)) return false;
    const k = key(ref);
    const old = this.states()[k];
    if (old?.status !== 'ready' || old.saving) return false;
    const generation = this.generation;
    // A refresh started before this write cannot overwrite its confirmed result.
    this.reads.set(k, ++this.sequence);
    this.update(k, { ...old, saving: true, error: undefined });
    try {
      const response = await firstValueFrom(this.injector.get(DatatugApiService).post<FavoriteResponse>('datatug/favorites/set', { expectedActor: this.actor(), project: project(ref), type, id, selected }).pipe(takeUntil(this.actorChanged), takeUntilDestroyed(this.destroyRef)));
      if (generation !== this.generation) return false;
      this.update(k, { status: 'ready', items: response.items });
      return true;
    } catch (error) {
      const code = (error as { error?: { code?: string } })?.error?.code;
      const message = code === 'favorites_limit'
        ? 'This project has 500 favorites. Remove a favorite before adding another.'
        : code === 'favorite_target_unavailable'
          ? 'This item could not be verified. Reopen it and try saving your favorite again.'
          : 'Could not save your favorite. Try again.';
      if (generation === this.generation) this.update(k, { ...old, saving: false, error: message });
      return false;
    }
  }
  private update(k: string, state: FavoriteState): void { this.states.update(states => ({ ...states, [k]: state })); }
}
