import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { IonButton, IonItem, IonLabel } from '@ionic/angular';
import { SneatAuthStateService, type ISneatAuthState } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import {
  firstValueFrom,
  fromEvent,
  map,
  Observable,
  of,
  takeUntil,
} from 'rxjs';
import {
  AgentTableRef,
  LinkProblem,
  classifyAgentError,
} from '../../agent-links/agent-link-api.service';
import { LinkProblemComponent } from '../../agent-links/link-problem/link-problem.component';
import { IProjectRef } from '../../core/project-context';
import { EnvironmentService } from '../../services/unsorted/environment.service';
import { agentBaseUrl } from '../../services/repo/agent-url';
import { projectPageHref } from '../../nav/project-page-href';
import { ControlledProductSessionService } from '../controlled/controlled-product-session.service';
import { RetainedTable } from '../controlled/retained-table';
import { TableEnvelopeBinding } from '../controlled/table-envelope';
import {
  TableJson,
  TableNumber,
  wireObject,
  wireString,
} from '../controlled/table-wire-json';
import { DataAccessApiService } from '../data-access-api.service';
import {
  HostedTableDescriptor,
  HostedTableVisit,
} from './hosted-table-descriptor';

interface AuthEmission {
  readonly value: ISneatAuthState | undefined;
}

export interface ManagedTableSource {
  readonly ref: IProjectRef;
  readonly environment: string;
  readonly catalog: string;
  readonly namespace: string;
  readonly name: string;
  readonly href: string;
}
/** Discovery is automatic; row reads and authorization are always explicit. No native row/schema fallback. */
@Component({
  selector: 'sneat-datatug-managed-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonItem, IonLabel, RouterLink, LinkProblemComponent],
  template: `@if (discoveryProblem(); as failure) {
      <sneat-datatug-link-problem
        [problem]="failure.problem"
        [tableRef]="failure.ref"
        [storeId]="failure.ref.storeId"
        (checkAgain)="discover()"
      />
    } @else if (mode() !== 'legacy') {
      <ion-item
        ><ion-label
          >Controlled table preview
          <p>{{ source().namespace }}.{{ source().name }}</p></ion-label
        ></ion-item
      >
      @if (message()) {
        <p role="status">{{ message() }}</p>
      }
      <ion-button
        fill="outline"
        [disabled]="busy() || !active()"
        (click)="discover()"
        >Refresh source</ion-button
      >
      @if (descriptor().status === 'available') {
        <ion-button [disabled]="busy() || !active()" (click)="read()"
          >Read table</ion-button
        >
        @if (accessHref(); as href) {
          <a [routerLink]="href">Request or review access</a>
        }
        @if (canAuthorize()) {
          <ion-button
            fill="outline"
            [disabled]="busy() || !active()"
            (click)="authorize()"
            >Authorize product read</ion-button
          >
        }
      }
      <p>
        Read-only preview. Record, keys, relationships, filters and semantic
        actions are unavailable here.
      </p>
      @if (columns().length) {
        <h2>Columns</h2>
        <ul>
          @for (column of columns(); track $index) {
            <li>{{ column }}</li>
          }
        </ul>
        <h2>Grid</h2>
        <div
          class="managed-table-grid"
          role="region"
          aria-label="Controlled table rows"
          tabindex="0"
          style="overflow:auto"
        >
          <table>
            <thead>
              <tr>
                @for (column of columns(); track $index) {
                  <th scope="col">{{ column }}</th>
                }
              </tr>
            </thead>
            <tbody>
              @for (row of rows(); track $index) {
                <tr>
                  @for (cell of row; track $index) {
                    <td>{{ cell }}</td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    }`,
})
export class ManagedTableComponent {
  readonly source = input.required<ManagedTableSource>();
  readonly active = input(true);
  readonly legacy = output<boolean>();
  readonly mode = signal<'pending' | 'controlled' | 'legacy'>('pending');
  readonly message = signal(
    'Checking this source before choosing a read transport.',
  );
  readonly discoveryProblem = signal<
    { readonly problem: LinkProblem; readonly ref: AgentTableRef } | undefined
  >(undefined);
  readonly busy = signal(false);
  readonly columns = signal<readonly string[]>([]);
  readonly rows = signal<readonly (readonly string[])[]>([]);
  readonly descriptor = signal<HostedTableDescriptor>({
    status: 'unavailable',
  });
  private readonly environments = inject(EnvironmentService);
  private readonly api = inject(DataAccessApiService);
  private readonly product = inject(ControlledProductSessionService, {
    optional: true,
  });
  private readonly agent = inject(AgentContextService);
  private readonly router = inject(Router);
  private readonly auth = inject(SneatAuthStateService, { optional: true });
  // Every observed raw emission is distinct, including same-UID refresh and actor ABA.
  private readonly authEmissions: Observable<AuthEmission> = this.auth
    ? this.auth.authState.pipe(map((value): AuthEmission => ({ value })))
    : of<AuthEmission>({ value: undefined });
  private readonly account = toSignal(this.authEmissions);
  private readonly nativeInfo = computed(() =>
    this.agent.contextFor(agentBaseUrl(this.source().ref.storeId)).info(),
  );
  private generation = 0;
  private readIntent?: object;
  private operation?: AbortController;
  private retained?: RetainedTable;
  private visit = new HostedTableVisit();
  private visitKey = '';
  private wasActive = false;
  private destinationOwner?: readonly unknown[];
  private destinationPath?: string;
  private tableDestinationOwner?: object;
  readonly canAuthorize = computed(() => {
    const d = this.descriptor();
    return (
      d.status === 'available' &&
      !!this.product?.configured(d.connection) &&
      (this.product.mode() !== 'product' ||
        !this.product.signedIn(d.connection))
    );
  });
  readonly accessHref = computed(() => {
    const d = this.descriptor();
    if (d.status !== 'available' || !this.product?.configured(d.connection))
      return undefined;
    const ref = {
      storeId: 'firestore',
      projectId: d.connection.projectId,
      spaceID: d.connection.spaceID,
    };
    const query = new URLSearchParams({
      connectionId: d.connection.connectionId,
      tableReturn: this.source().href,
    });
    return projectPageHref(ref, 'access') + '?' + query;
  });
  constructor() {
    effect(() => {
      const source = this.source(),
        active = this.active();
      const account = this.account(),
        native = this.nativeInfo();
      untracked(() => {
        const owner = [source, account, native];
        if (
          this.wasActive &&
          this.destinationOwner?.some((value, index) => value !== owner[index])
        ) {
          if (this.destinationPath)
            this.product?.cancelTableDestination(
              this.destinationPath,
              this.tableDestinationOwner,
            );
          this.product?.cancelTableDestination(
            source.href,
            this.tableDestinationOwner,
          );
        }
        this.destinationOwner = owner;
        this.destinationPath = source.href;
        if (active)
          this.tableDestinationOwner = this.product?.ownTableDestination(
            source.href,
            this.tableDestinationOwner,
          );
        const key = JSON.stringify([
          source.ref,
          source.environment,
          source.catalog,
        ]);
        if (key !== this.visitKey || (active && !this.wasActive)) {
          this.visit = new HostedTableVisit();
          this.visitKey = key;
        }
        this.wasActive = active;
        this.cancel();
        this.mode.set('pending');
        this.legacy.emit(false);
        if (active) void this.discover();
        else
          this.product?.cancelTableDestination(
            source.href,
            this.tableDestinationOwner,
          );
      });
    });
    let productRevision = this.product?.revision();
    effect(() => {
      const revision = this.product?.revision();
      if (revision === productRevision) return;
      productRevision = revision;
      untracked(() => {
        // Product account changes must not replay an unrelated ordinary native read.
        if (this.mode() === 'legacy' || !this.active()) return;
        this.cancel();
        this.tableDestinationOwner = this.product?.ownTableDestination(
          this.source().href,
          this.tableDestinationOwner,
        );
        this.mode.set('pending');
        this.legacy.emit(false);
        void this.discover();
      });
    });
    // Component destruction owns all pending fetches and the retained-byte expiry timer.
    inject(DestroyRef).onDestroy(() => {
      if (this.destinationPath)
        this.product?.cancelTableDestination(
          this.destinationPath,
          this.tableDestinationOwner,
        );
      this.cancel();
    });
  }
  private purge(): void {
    this.columns.set([]);
    this.rows.set([]);
  }
  private cancel(): void {
    this.discoveryProblem.set(undefined);
    this.readIntent = undefined;
    this.generation++;
    this.operation?.abort();
    this.operation = undefined;
    this.retained?.clear();
    this.retained = undefined;
    this.purge();
    this.busy.set(false);
  }
  private capture() {
    const generation = this.generation,
      source = this.source(),
      account = this.account(),
      native = this.nativeInfo(),
      revision = this.product?.revision();
    return () =>
      generation === this.generation &&
      this.active() &&
      this.source() === source &&
      this.account() === account &&
      this.nativeInfo() === native &&
      this.product?.revision() === revision &&
      this.router.url === source.href;
  }
  async discover(): Promise<void> {
    await this.discoverOwned();
  }
  private async discoverOwned(intent?: object): Promise<
    | {
        descriptor: HostedTableDescriptor;
        source: ManagedTableSource;
        current: () => boolean;
      }
    | undefined
  > {
    if (!this.active()) return;
    this.cancel();
    this.readIntent = intent;
    const current = this.capture();
    const source = this.source();
    const controller = new AbortController();
    this.operation = controller;
    this.mode.set('pending');
    this.legacy.emit(false);
    this.descriptor.set({ status: 'unavailable' });
    this.busy.set(true);
    try {
      const result = await firstValueFrom(
        this.environments
          .getCatalogTables(source.ref, source.environment, source.catalog)
          .pipe(takeUntil(fromEvent(controller.signal, 'abort'))),
      );
      if (!current()) return;
      const descriptor = this.visit.decode(result);
      this.product?.confirmTableDestination(
        source.href,
        descriptor.status === 'available' ? descriptor.connection : undefined,
        this.tableDestinationOwner,
      );
      if (!current()) return;
      this.descriptor.set(descriptor);
      if (descriptor.status === 'absent') {
        this.mode.set('legacy');
        this.legacy.emit(true);
        this.message.set('');
      } else {
        this.mode.set('controlled');
        this.message.set(
          descriptor.status === 'available' &&
            this.product?.configured(descriptor.connection)
            ? 'Choose Read table explicitly. Source discovery does not grant row access.'
            : 'Controlled table reading is unavailable for this source. No native fallback was attempted.',
        );
      }
      return { descriptor, source, current };
    } catch (error) {
      if (current()) {
        this.product?.confirmTableDestination(
          source.href,
          undefined,
          this.tableDestinationOwner,
        );
        if (!current()) return;
        this.discoveryProblem.set({
          problem: classifyAgentError(error),
          ref: {
            storeId: source.ref.storeId,
            project: source.ref.projectId,
            env: source.environment,
            source: source.catalog,
            table: { schema: source.namespace, name: source.name },
          },
        });
        this.mode.set('controlled');
        this.message.set(
          'Source discovery failed. Refresh explicitly; a failed read does not prove this is a legacy source.',
        );
      }
    } finally {
      if (current()) this.busy.set(false);
    }
    return undefined;
  }
  async authorize(): Promise<void> {
    const d = this.descriptor();
    if (
      !this.active() ||
      this.busy() ||
      d.status !== 'available' ||
      !this.product?.configured(d.connection)
    )
      return;
    try {
      await this.product.authorize(d.connection, this.source().href);
    } catch {
      this.message.set(
        'Product authorization was not completed. No table read was replayed.',
      );
    }
  }
  async read(): Promise<void> {
    if (this.busy() || !this.active()) return;
    // The click owns its original complete intent BEFORE discovery yields. An automatic
    // replacement discovery must never lend its result or actor to this continuation.
    const intent = {},
      sourceAtClick = this.source(),
      account = this.account(),
      native = this.nativeInfo(),
      revision = this.product?.revision(),
      visit = this.visit;
    const clickCurrent = () =>
      this.readIntent === intent &&
      this.active() &&
      this.source() === sourceAtClick &&
      this.account() === account &&
      this.nativeInfo() === native &&
      this.product?.revision() === revision &&
      this.visit === visit &&
      this.router.url === sourceAtClick.href;
    // Native table membership is deliberately NOT a row authority gate.
    const admitted = await this.discoverOwned(intent);
    if (!admitted || !clickCurrent() || !admitted.current()) return;
    const { descriptor: d, source } = admitted;
    if (
      d.status !== 'available' ||
      !this.product?.configured(d.connection) ||
      !this.product.signedIn(d.connection)
    )
      return;
    const current = () => clickCurrent() && admitted.current();
    const controller = new AbortController();
    this.operation = controller;
    this.busy.set(true);
    this.message.set('Reading the current authorized preview…');
    try {
      const transport = this.product.productTableContext(d.connection);
      const protection = await this.api.protection(
        d.connection,
        d.connection.connectionId,
        controller.signal,
      );
      if (!current() || !transport.current()) return;
      if (
        protection.protection.readPosture !== 'exact-v1' ||
        !sameSourceFingerprint(protection.connection.fingerprint, d.fingerprint)
      )
        throw new Error('Source identity changed.');
      const owner = new RetainedTable(
        { ...transport, current: () => current() && transport.current() },
        () => this.purge(),
      );
      this.retained = owner;
      const nonce = Array.from(
        crypto.getRandomValues(new Uint8Array(16)),
        (v) => v.toString(16).padStart(2, '0'),
      ).join('');
      const binding: TableEnvelopeBinding = {
        connection: d.connection,
        operation: {
          object: { namespace: source.namespace, name: source.name },
          maxRows: 100,
          maxBytes: 262144,
        },
        nonce,
        subject: {
          realm: transport.identity.realm,
          kind: 'user',
          id: transport.identity.subject,
        },
        fingerprint: d.fingerprint,
      };
      await owner.read(binding, (payload) => {
        if (current()) this.reveal(payload);
      });
      if (current())
        this.message.set(
          'Current read-only preview. A later read requires fresh authority.',
        );
    } catch {
      if (current()) {
        this.retained?.clear();
        this.message.set(
          'Table access is unavailable or its source/authority changed. Request access, then read again explicitly.',
        );
      }
    } finally {
      if (current()) this.busy.set(false);
    }
  }
  private reveal(payload: TableJson): void {
    const value = wireObject(payload, ['columns', 'rows', 'preview']);
    this.columns.set(
      (value['columns'].value as readonly TableJson[]).map(wireString),
    );
    this.rows.set(
      (value['rows'].value as readonly TableJson[]).map((row) =>
        (row.value as readonly TableJson[]).map((cell) =>
          cell.value instanceof TableNumber
            ? cell.value.token
            : typeof cell.value === 'string'
              ? cell.value
              : cell.raw,
        ),
      ),
    );
  }
}

export function sameSourceFingerprint(
  actual: TableEnvelopeBinding['fingerprint'],
  expected: TableEnvelopeBinding['fingerprint'],
): boolean {
  return (
    Object.keys(actual).length === Object.keys(expected).length &&
    Object.keys(expected).every(
      (key) =>
        actual[key as keyof typeof actual] ===
        expected[key as keyof typeof expected],
    )
  );
}
