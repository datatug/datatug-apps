import { Router } from '@angular/router';
import { DestroyRef, Injectable, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { SneatAuthStateService } from '@sneat/auth-core';
import { isLocalProjectRef, type IProjectRef } from '../core/project-context';
import { DataGraph, dataTugHref, snapshotDigest } from './data-graph';
const PREFIX = 'datatug:graph-return:';
interface ReturnContext {
  path: string;
  actor: string;
  expires: number;
  owner?: string;
}
/** Only DataTug stores the local navigation context. The graph receives no agent endpoint or credential. */
@Injectable({ providedIn: 'root' })
export class GraphNavigationService {
  private readonly auth = toSignal(inject(SneatAuthStateService).authState);
  readonly ready = computed(
    () => !!this.auth() && this.auth()?.status !== 'authenticating',
  );
  private readonly actor = computed(() =>
    this.auth()?.status === 'authenticated'
      ? (this.auth()?.user?.uid ?? 'anonymous')
      : 'anonymous',
  );
  private readonly router = inject(Router, { optional: true });
  private readonly owner = crypto.randomUUID();
  private channel?: BroadcastChannel;
  constructor() {
    inject(DestroyRef).onDestroy(() => this.channel?.close());
  }
  /** Browser databases remain in the originating tab; only an opaque handle leaves DataTug. */
  returnHref(value: string): string {
    if (!this.ready())
      throw new Error(
        'Wait for account access before creating a graph return link.',
      );
    if (!this.channel && typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel('datatug-graph-return-v1');
      this.channel.onmessage = async (event) => {
        const { type, id, requestId } = event.data ?? {};
        if (type !== 'open' || typeof requestId !== 'string') return;
        const record = this.contexts.get(id),
          path = this.resolve(id);
        if (record?.owner !== this.owner || !path || !this.router) return;
        const opened = await this.router.navigateByUrl(path).catch(() => false);
        if (opened) window.focus();
        this.channel?.postMessage({
          type: 'opened',
          id,
          requestId,
          owner: this.owner,
          opened,
        });
      };
    }
    return this.register(value, this.actor(), true);
  }
  inOriginalTab(id: string): boolean {
    return !!this.record(id)?.owner;
  }
  async openInOriginalTab(id: string): Promise<boolean> {
    const record = this.record(id);
    if (
      !record?.owner ||
      !this.resolve(id) ||
      typeof BroadcastChannel === 'undefined'
    )
      return false;
    if (record.owner === this.owner)
      return (await this.router?.navigateByUrl(record.path)) ?? false;
    return new Promise((resolve) => {
      const channel = new BroadcastChannel('datatug-graph-return-v1'),
        requestId = crypto.randomUUID();
      const finish = (opened: boolean) => {
        clearTimeout(timer);
        channel.close();
        resolve(opened);
      };
      const timer = setTimeout(() => finish(false), 3000);
      channel.onmessage = (event) => {
        const reply = event.data;
        if (
          reply?.type === 'opened' &&
          reply.id === id &&
          reply.requestId === requestId &&
          reply.owner === record.owner
        )
          finish(reply.opened === true);
      };
      channel.postMessage({ type: 'open', id, requestId });
    });
  }
  private path(value: string): string {
    const url = new URL(value, 'https://datatug.app'),
      clean = new URL(url);
    const token = clean.searchParams.get('demoContinuation');
    if (token && !/^[a-f0-9-]{36}$/.test(token))
      throw new Error('Invalid browser continuation.');
    clean.searchParams.delete('demoContinuation');
    dataTugHref(clean.href);
    if (
      url.origin !== 'https://datatug.app' ||
      url.pathname.startsWith('/graph-return/')
    )
      throw new Error('Invalid graph return route.');
    return url.pathname + url.search;
  }
  private readonly contexts = new Map<string, ReturnContext>();
  private readonly byPath = new Map<string, string>();
  async seal(graph: DataGraph, ref: IProjectRef): Promise<DataGraph> {
    if (!isLocalProjectRef(ref)) return graph;
    if (!this.ready())
      throw new Error('Wait for account access before opening a local graph.');
    const actor = this.actor(),
      hashes = new Map(
        await Promise.all(
          graph.nodes.map(
            async (n) => [n.id, await snapshotDigest(n.id)] as const,
          ),
        ),
      );
    if (actor !== this.actor())
      throw new Error('Account changed during graph creation.');
    const href = (value: string) => {
      const url = new URL(dataTugHref(value));
      if (url.pathname.startsWith('/graph-return/')) {
        const id = url.pathname.slice('/graph-return/'.length);
        if (!this.resolve(id))
          throw new Error('Graph return context is unavailable.');
        return url.href;
      }
      return this.register(value, actor);
    };
    return {
      ...graph,
      project: { ...graph.project, href: href(graph.project.href) },
      nodes: graph.nodes.map((n) => ({
        ...n,
        id: hashes.get(n.id) as string,
        ...(n.href ? { href: href(n.href) } : {}),
      })),
      edges: await Promise.all(
        graph.edges.map(async (e) => ({
          ...e,
          id: await snapshotDigest(e.id),
          source: hashes.get(e.source) as string,
          target: hashes.get(e.target) as string,
        })),
      ),
    };
  }
  private register(value: string, actor: string, original = false): string {
    const path = this.path(value),
      key = JSON.stringify([actor, path, original]),
      known = this.byPath.get(key);
    if (known && this.resolve(known))
      return 'https://datatug.app/graph-return/' + known;
    if (this.contexts.size >= 5000)
      throw new Error('Local graph navigation exceeds 5000 entries.');
    const id = crypto.randomUUID().replaceAll('-', ''),
      record: ReturnContext = {
        path,
        actor,
        expires: Date.now() + 60 * 60 * 1000,
        ...(original ? { owner: this.owner } : {}),
      };
    this.contexts.set(id, record);
    this.byPath.set(key, id);
    try {
      localStorage.setItem(PREFIX + id, JSON.stringify(record));
    } catch {
      /* Memory-only contexts remain usable in the original tab; another tab shows recovery. */
    }
    return 'https://datatug.app/graph-return/' + id;
  }
  private record(id: string): ReturnContext | undefined {
    if (!this.ready() || !/^[a-f0-9]{32}$/.test(id)) return undefined;
    let record = this.contexts.get(id);
    if (!record)
      try {
        const text = localStorage.getItem(PREFIX + id);
        if (text && text.length <= 20000)
          record = JSON.parse(text) as ReturnContext;
      } catch {
        return undefined;
      }
    if (
      !record ||
      record.actor !== this.actor() ||
      !Number.isFinite(record.expires) ||
      record.expires < Date.now() ||
      typeof record.path !== 'string'
    )
      return undefined;
    return record;
  }
  resolve(id: string): string | undefined {
    const record = this.record(id);
    if (!record) return undefined;
    try {
      return this.path(record.path);
    } catch {
      return undefined;
    }
  }
}
