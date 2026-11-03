import type { QueryDockEngine, QueryDockRunPhase } from '@datatug/querydock';
import { Injectable, DestroyRef, inject, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { OFFLINE_MANIFEST, offlineAssets, verifyOfflineCache } from './cache';
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}
@Injectable({ providedIn: 'root' })
export class QueryDockOffline {
  readonly state = signal<
    'unsupported' | 'not-ready' | 'checking' | 'ready' | 'error'
  >('not-ready');
  readonly online = signal(navigator.onLine);
  readonly update = signal(false);
  readonly brokenVersion = signal(false);
  readonly installable = signal(false);
  readonly installed = signal(
    matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
  );
  readonly #updates = inject(SwUpdate, { optional: true });
  readonly #version =
    document.querySelector<HTMLMetaElement>(
      'meta[name="querydock-offline-version"]',
    )?.content ?? '';
  #prompt: InstallPrompt | undefined;
  #disposed = false;
  #pageActive = true;
  #checkGeneration = 0;
  #failedStartupVersion: string | undefined;
  #preparation: AbortController | undefined;
  constructor() {
    const destroy = inject(DestroyRef);
    const connection = () => {
      // Connectivity leaves cached bytes unchanged. Native cache reads here
      // can race immediate navigation in WebKit.
      this.online.set(navigator.onLine);
    };
    const verify = () => {
      connection();
      void this.check();
    };
    const suspend = () => {
      // Full-document navigation need not destroy Angular's injector. A BFCache
      // return keeps this service/workspace, but must start a fresh cache proof.
      this.#pageActive = false;
      this.#checkGeneration++;
      this.#preparation?.abort();
      this.state.set('not-ready');
    };
    const resume = (event: PageTransitionEvent) => {
      if (!event.persisted || this.#disposed) return;
      this.#pageActive = true;
      verify();
    };
    const prompt = (event: Event) => {
      event.preventDefault();
      this.#prompt = event as InstallPrompt;
      this.installable.set(true);
    };
    const installed = () => {
      this.installed.set(true);
      this.installable.set(false);
      this.#prompt = undefined;
    };
    window.addEventListener('online', connection);
    window.addEventListener('offline', connection);
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', resume);
    window.addEventListener('beforeinstallprompt', prompt);
    window.addEventListener('appinstalled', installed);
    const versions = this.#updates?.versionUpdates.subscribe((event) => {
      if (event.type === 'VERSION_READY') this.update.set(true);
      if (event.type === 'VERSION_INSTALLATION_FAILED') this.state.set('error');
    });
    const broken = this.#updates?.unrecoverable.subscribe(() => {
      this.brokenVersion.set(true);
      this.state.set('error');
    });
    navigator.serviceWorker?.addEventListener('controllerchange', verify);
    destroy.onDestroy(() => {
      this.#disposed = true;
      suspend();
      versions?.unsubscribe();
      broken?.unsubscribe();
      window.removeEventListener('online', connection);
      window.removeEventListener('offline', connection);
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('beforeinstallprompt', prompt);
      window.removeEventListener('appinstalled', installed);
      navigator.serviceWorker?.removeEventListener('controllerchange', verify);
    });
    void this.check();
  }
  private current(generation: number): boolean {
    return (
      !this.#disposed &&
      this.#pageActive &&
      generation === this.#checkGeneration
    );
  }
  async check(): Promise<void> {
    if (this.#disposed || !this.#pageActive || this.state() === 'checking')
      return;
    if (
      !('serviceWorker' in navigator) ||
      !('caches' in window) ||
      !/^[a-f0-9]{64}$/.test(this.#version)
    ) {
      this.state.set('unsupported');
      return;
    }
    if (!navigator.serviceWorker.controller) {
      this.state.set('not-ready');
      return;
    }
    const generation = ++this.#checkGeneration;
    this.state.set('checking');
    try {
      const valid = await verifyOfflineCache(
        caches,
        location.origin,
        this.#version,
        () => this.current(generation),
      );
      if (this.current(generation))
        this.state.set(
          valid
            ? this.#failedStartupVersion === this.#version
              ? 'error'
              : 'ready'
            : 'not-ready',
        );
    } catch {
      if (this.current(generation)) this.state.set('error');
    }
  }
  async executionFailed(
    engine: QueryDockEngine,
    phase: QueryDockRunPhase | null,
  ): Promise<void> {
    // SQL/seed/bind failures do not imply missing runtime assets. The workspace
    // already distinguishes parameter preflight from genuine initialization.
    if (
      this.#disposed ||
      !this.#pageActive ||
      engine !== 'sqlite' ||
      phase !== 'initializing'
    )
      return;
    const generation = ++this.#checkGeneration;
    this.#failedStartupVersion = this.#version;
    this.#preparation?.abort();
    this.state.set('error');
    if (!navigator.serviceWorker?.controller || !('caches' in window)) return;
    try {
      const valid = await verifyOfflineCache(
        caches,
        location.origin,
        this.#version,
        () => this.current(generation),
      );
      // Even intact bytes do not turn a failed startup into a successful engine
      // proof. The same document version stays failed until a real SQLite Run succeeds.
      if (this.current(generation))
        this.state.set(valid ? 'error' : 'not-ready');
    } catch {
      if (this.current(generation)) this.state.set('error');
    }
  }
  async executionSucceeded(engine: QueryDockEngine): Promise<void> {
    if (
      this.#disposed ||
      !this.#pageActive ||
      engine !== 'sqlite' ||
      this.#failedStartupVersion !== this.#version
    )
      return;
    this.#failedStartupVersion = undefined;
    // Supersede older failure/cache checks, then verify this document's version.
    this.#checkGeneration++;
    this.state.set('not-ready');
    await this.check();
  }
  async prepare(): Promise<void> {
    if (this.#disposed || !this.#pageActive) return;
    if (
      !navigator.serviceWorker?.controller ||
      !navigator.onLine ||
      this.state() === 'checking'
    ) {
      await this.check();
      return;
    }
    const generation = ++this.#checkGeneration;
    const current = () => this.current(generation);
    this.state.set('checking');
    const controller = new AbortController();
    this.#preparation = controller;
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const response = await fetch(OFFLINE_MANIFEST, {
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      });
      if (!current()) return;
      const text = await response.text();
      if (!current()) return;
      if (!response.ok || text.length > 128 * 1024)
        throw new Error('Offline inventory unavailable.');
      const inventory = offlineAssets(JSON.parse(text), this.#version);
      for (const item of inventory.resources) {
        if (!current()) return;
        const resource = await fetch(item.url, {
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
        });
        if (!current()) return;
        if (!resource.ok) throw new Error('Offline resource unavailable.');
        // Consume each response; the official worker awaits its cache.put before returning.
        await resource.arrayBuffer();
        if (!current()) return;
      }
      if (
        !(await verifyOfflineCache(
          caches,
          location.origin,
          this.#version,
          current,
        ))
      )
        throw new Error('Offline cache incomplete.');
      if (current())
        this.state.set(
          this.#failedStartupVersion === this.#version ? 'error' : 'ready',
        );
    } catch {
      if (current()) this.state.set('error');
    } finally {
      clearTimeout(timer);
      if (this.#preparation === controller) this.#preparation = undefined;
    }
  }
  async checkForUpdate(): Promise<void> {
    if (!navigator.onLine || !this.#updates?.isEnabled) return;
    try {
      await this.#updates.checkForUpdate();
    } catch {
      this.state.set('error');
    }
  }
  async install(): Promise<void> {
    const prompt = this.#prompt;
    if (!prompt) return;
    this.#prompt = undefined;
    this.installable.set(false);
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch {
      /* The browser may dismiss its own prompt. */
    }
  }
}
