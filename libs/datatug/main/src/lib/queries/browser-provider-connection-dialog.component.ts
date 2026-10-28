import {
  ChangeDetectionStrategy,
  Component,
  Input,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  IonButton,
  IonButtons,
  IonCheckbox,
  IonContent,
  IonFooter,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonNote,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { ClassName, SneatBaseModalComponent } from '@sneat/ui';
import type { TugQLSchema } from '@dalgo/core';
import { BrowserProviderCatalog } from './browser-provider-catalog';
import type { BrowserProviderCatalogEntry } from './browser-provider-catalog';
import {
  BrowserProviderConnectionCoordinator,
  type BrowserProviderConnection,
  type BrowserProviderDialogOwner,
} from './browser-provider-connection.service';
import type {
  BrowserProviderConfiguredMetadata,
  BrowserProviderCredentials,
  BrowserProviderDiscoveredResource,
  BrowserProviderKeyType,
} from './browser-provider-factory';
import { BROWSER_PROVIDER_CONFIGURED_METADATA_SPECS } from './browser-provider-factory';
import type {
  BrowserProviderProfile,
  BrowserProviderScope,
} from './browser-provider-profile';
import type { StoredBrowserProviderProfile } from './browser-provider-profiles';

type DialogView = 'sources' | 'form';

interface ManualTable {
  readonly name: string;
  readonly fields: string;
}

interface DiscoveredTable {
  readonly name: string;
  readonly available: readonly string[];
  readonly fields: readonly string[];
  readonly enabled: boolean;
}

const MAX_FIELD = 128;
const MAX_CONFIGURED_FIELDS = 256;
/** The same simple identifier rule the profile and factory normalizers apply. */
const CONFIGURED_COLUMN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u;

function parseFields(raw: string): readonly string[] {
  const seen = new Set<string>();
  return raw
    .split(/[,\n]/u)
    .map((value) => value.trim())
    .filter((value) => {
      if (!value || value.length > MAX_FIELD || seen.has(value)) return false;
      seen.add(value);
      return true;
    });
}

/**
 * Configured mode keeps every nonempty declaration, including a duplicate or an
 * over-long name, so the form can report it instead of silently dropping the
 * column and admitting partial metadata. The legacy `parseFields` above stays
 * unchanged for document/manual providers.
 */
function declaredFields(raw: string): readonly string[] {
  return raw
    .split(/[,\n]/u)
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

function manualSchema(tables: readonly ManualTable[]): TugQLSchema | undefined {
  const normalized = tables.flatMap((table) => {
    const name = table.name.trim();
    const fields = parseFields(table.fields);
    return name && fields.length
      ? [{ name: name.slice(0, MAX_FIELD), fields }]
      : [];
  });
  return normalized.length ? { tables: normalized } : undefined;
}

function discoveredSchema(
  tables: readonly DiscoveredTable[],
): TugQLSchema | undefined {
  const normalized = tables.flatMap((table) =>
    table.enabled && table.fields.length
      ? [{ name: table.name, fields: [...table.fields] }]
      : [],
  );
  return normalized.length ? { tables: normalized } : undefined;
}

/**
 * Device-local connection sheet. Every vendor call, credential and error
 * mapping belongs to the selected factory; this component only renders the
 * catalog metadata, collects session credentials and reports safe status.
 */
@Component({
  selector: 'sneat-datatug-browser-provider-connection',
  standalone: true,
  templateUrl: './browser-provider-connection-dialog.component.html',
  styleUrl: './browser-provider-connection-dialog.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    {
      provide: ClassName,
      useValue: 'BrowserProviderConnectionDialogComponent',
    },
  ],
  imports: [
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonIcon,
    IonContent,
    IonFooter,
    IonList,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonNote,
    IonInput,
    IonSelect,
    IonSelectOption,
    IonCheckbox,
    IonSpinner,
  ],
})
export class BrowserProviderConnectionDialogComponent
  extends SneatBaseModalComponent
  implements OnInit, OnDestroy
{
  private readonly catalog = inject(BrowserProviderCatalog);
  private readonly coordinator = inject(BrowserProviderConnectionCoordinator);

  private scopeValue?: BrowserProviderScope;
  private credentials: Record<string, string> = {};
  private dialogOwner?: BrowserProviderDialogOwner;
  private formRevision = 0;

  @Input({ required: true }) set scope(value: BrowserProviderScope) {
    this.scopeValue = value;
  }
  get scope(): BrowserProviderScope | undefined {
    return this.scopeValue;
  }

  /** The page creates one explicit overlay identity per opening. */
  @Input() modalId?: string;
  /** The page may pre-claim its dialog lifetime so leave/destroy can revoke it. */
  @Input() owner?: BrowserProviderDialogOwner;

  readonly entries = this.catalog.list();
  readonly view = signal<DialogView>('sources');
  readonly formGeneration = signal(0);
  readonly selectedProvider = signal<BrowserProviderCatalogEntry | undefined>(undefined);
  readonly endpoint = signal('');
  readonly resource = signal('');
  readonly manualTables = signal<readonly ManualTable[]>([{ name: '', fields: '' }]);
  readonly discoveredTables = signal<readonly DiscoveredTable[]>([]);
  readonly credentialPresence = signal<Readonly<Record<string, boolean>>>({});
  /** Configured-mode identity: selected from the typed columns, owner-guaranteed. */
  readonly identityColumn = signal('');
  /** A native key's storage class, required only by kinds that declare one. */
  readonly identityType = signal<BrowserProviderKeyType | ''>('');
  readonly identityGuaranteed = signal(false);
  readonly tested = signal(false);
  readonly profileId = signal<string | undefined>(undefined);
  readonly expectedRevision = signal(0);
  readonly createdAt = signal<string | undefined>(undefined);
  readonly previousProfile = signal<BrowserProviderProfile | undefined>(undefined);
  readonly reopening = signal(false);
  readonly localError = signal<string | undefined>(undefined);
  readonly deleteCandidate = signal<string | undefined>(undefined);

  readonly profiles = this.coordinator.profiles;
  readonly profilesLoading = this.coordinator.profilesLoading;
  readonly profilesError = this.coordinator.profilesError;
  readonly stage = this.coordinator.stage;
  readonly serviceError = this.coordinator.error;
  readonly message = this.coordinator.message;
  readonly discovery = this.coordinator.discovery;
  readonly discoveryState = this.coordinator.discoveryState;
  readonly connectedProfileIds = this.coordinator.connectedProfileIds;

  /**
   * A configured provider (Supabase, libSQL) has no readable metadata document:
   * the person names one known table and guarantees its identity. Its form never
   * renders a discovery action or an extra-table control.
   */
  readonly configuredProvider = computed(
    () => !!this.selectedProvider()?.configuredMetadata,
  );

  /**
   * The controls this configured kind needs, declared with the kind rather than
   * hard-coded per provider: a libSQL identity also states its native storage
   * class, while PostgREST's JSON identity has one number type.
   */
  readonly configuredSpec = computed(() => {
    const kind = this.selectedProvider()?.configuredMetadata;
    return kind ? BROWSER_PROVIDER_CONFIGURED_METADATA_SPECS[kind] : undefined;
  });

  readonly requiresIdentityType = computed(
    () => (this.configuredSpec()?.identityTypes.length ?? 0) > 0,
  );

  readonly configuredFields = computed<readonly string[]>(() => {
    const table = this.manualTables()[0];
    return table ? declaredFields(table.fields) : [];
  });

  /**
   * The identity selector renders unique option values, while the full
   * declaration above (including duplicates) is still validated and reported.
   */
  readonly configuredColumnsForSelect = computed<readonly string[]>(() => {
    const seen = new Set<string>();
    return this.configuredFields().filter((field) => {
      if (seen.has(field)) return false;
      seen.add(field);
      return true;
    });
  });

  /**
   * Inline, on-touch feedback for a configured declaration this mode cannot
   * admit. Test and Connect stay disabled rather than letting the coordinator
   * silently accept the subset `parseFields` used to produce.
   */
  readonly configuredFieldsProblem = computed<string | undefined>(() => {
    if (!this.configuredProvider()) return undefined;
    const fields = this.configuredFields();
    if (fields.length > MAX_CONFIGURED_FIELDS)
      return `Select at most ${MAX_CONFIGURED_FIELDS} columns for one configured table. Nothing was removed from your list.`;
    const seen = new Set<string>();
    for (const [index, field] of fields.entries()) {
      if (!CONFIGURED_COLUMN.test(field))
        return `Column ${index + 1} is not a simple name of 1–64 letters, digits or underscores, starting with a letter or underscore. Nothing was removed from your list.`;
      if (seen.has(field))
        return `Column ${index + 1} repeats an earlier column. Remove the duplicate; nothing was removed from your list.`;
      seen.add(field);
    }
    return undefined;
  });

  readonly configuredIdentitySelected = computed(() => {
    const identity = this.identityColumn();
    return !!identity && this.configuredFields().includes(identity);
  });

  /** A kind that requires a native key class cannot be tested without one. */
  readonly configuredIdentityTypeMissing = computed(
    () =>
      this.requiresIdentityType() &&
      this.configuredIdentitySelected() &&
      !this.identityType(),
  );

  readonly configuredMetadata = computed<
    BrowserProviderConfiguredMetadata | undefined
  >(() => {
    const kind = this.selectedProvider()?.configuredMetadata;
    if (!kind || !this.identityGuaranteed()) return undefined;
    const column = this.identityColumn();
    if (!column || !this.configuredFields().includes(column)) return undefined;
    if (kind === 'libsql-known-relation') {
      const type = this.identityType();
      // The owner's native storage class is part of this kind's contract; an
      // omitted or invented class must never be guessed from a sampled value.
      if (!type) return undefined;
      return Object.freeze({
        kind: 'libsql-known-relation' as const,
        identity: Object.freeze({
          column,
          type,
          unique: true as const,
          nonNull: true as const,
          source: 'user-guarantee' as const,
        }),
      });
    }
    return Object.freeze({
      kind: 'postgrest-known-relation' as const,
      identity: Object.freeze({
        column,
        unique: true as const,
        nonNull: true as const,
        source: 'user-guarantee' as const,
      }),
    });
  });

  readonly schema = computed<TugQLSchema | undefined>(() => {
    if (this.configuredProvider()) {
      // The resource is the relation; the columns field holds the selection.
      const name = this.resource().trim();
      const fields = this.configuredFields();
      return name && fields.length
        ? { tables: [{ name: name.slice(0, MAX_FIELD), fields: [...fields] }] }
        : undefined;
    }
    const discovered = this.discovery();
    return discovered !== undefined
      ? discoveredSchema(this.discoveredTables())
      : manualSchema(this.manualTables());
  });

  readonly requiredCredentialsComplete = computed(() => {
    const entry = this.selectedProvider();
    if (!entry) return false;
    const presence = this.credentialPresence();
    return entry.credentials.every((field) => !field.required || presence[field.id]);
  });

  readonly canTest = computed(
    () =>
      !!this.selectedProvider() &&
      !!this.endpoint().trim() &&
      this.requiredCredentialsComplete() &&
      (!this.configuredProvider() ||
        (!!this.resource().trim() &&
          !this.configuredFieldsProblem() &&
          this.configuredFields().length > 0 &&
          this.configuredIdentitySelected() &&
          !!this.configuredMetadata())) &&
      !this.stage(),
  );

  readonly canDiscover = computed(
    () => !!this.tested() && !!this.selectedProvider() && !this.stage(),
  );

  readonly canConnect = computed(
    () =>
      !!this.selectedProvider() &&
      !!this.endpoint().trim() &&
      !!this.resource().trim() &&
      !!this.schema() &&
      !this.configuredFieldsProblem() &&
      (!!this.configuredMetadata() || !this.configuredProvider()) &&
      this.requiredCredentialsComplete() &&
      !this.stage(),
  );

  readonly canEnterManually = computed(
    () =>
      !this.configuredProvider() &&
      (this.discoveryState() === 'unsupported' ||
        this.discoveryState() === 'failed' ||
        this.discovery() === undefined),
  );

  readonly stageMessage = computed(() => {
    switch (this.stage()) {
      case 'test':
        return 'Testing the connection…';
      case 'discover':
        return 'Looking for databases…';
      case 'connect':
        return 'Opening the database…';
      default:
        return undefined;
    }
  });

  ngOnInit(): void {
    const scope = this.scopeValue;
    // A page-created dialog already holds a pre-claimed lifetime; adopting it
    // must never let a stale late-opening dialog supersede a newer one. A
    // dialog constructed without a page owner claims its own lifetime.
    this.dialogOwner = this.owner ?? this.coordinator.claimOwner();
    // A dialog that a page context change made stale must not re-enter its old
    // scope and reset the shared coordinator away from the newer principal.
    if (!this.coordinator.isOwnerCurrent(this.dialogOwner)) return;
    if (scope && this.coordinator.isScopeCurrent(scope))
      void this.coordinator.loadProfiles(scope, this.dialogOwner);
  }

  override ngOnDestroy(): void {
    // Revoking is synchronous and affects only this dialog: a newer dialog in
    // the same scope keeps its pending work and its committed runtime.
    const owner = this.dialogOwner;
    this.dialogOwner = undefined;
    this.clearCredentials();
    if (owner) this.coordinator.releaseOwner(owner);
    super.ngOnDestroy();
  }

  providerTitle(providerId: string): string {
    return this.catalog.entry(providerId)?.title ?? providerId;
  }

  providerInstalled(providerId: string): boolean {
    return !!this.catalog.entry(providerId);
  }

  isConnected(profileId: string): boolean {
    return this.connectedProfileIds().has(profileId);
  }

  chooseProvider(entry: BrowserProviderCatalogEntry): void {
    this.cancelOwnedWork();
    this.clearCredentials();
    this.formGeneration.update((value) => value + 1);
    ++this.formRevision;
    this.view.set('form');
    this.selectedProvider.set(entry);
    this.endpoint.set('');
    this.resource.set('');
    this.manualTables.set([{ name: '', fields: '' }]);
    this.discoveredTables.set([]);
    this.credentialPresence.set({});
    this.identityColumn.set('');
    this.identityType.set('');
    this.identityGuaranteed.set(false);
    this.tested.set(false);
    this.profileId.set(undefined);
    this.expectedRevision.set(0);
    this.createdAt.set(undefined);
    this.previousProfile.set(undefined);
    this.reopening.set(false);
    this.localError.set(undefined);
    this.deleteCandidate.set(undefined);
  }

  openSaved(stored: StoredBrowserProviderProfile): void {
    const entry = this.catalog.entry(stored.profile.providerId);
    if (!entry) {
      this.localError.set(
        'This saved database provider is not available in this DataTug version.',
      );
      return;
    }
    this.cancelOwnedWork();
    this.clearCredentials();
    this.formGeneration.update((value) => value + 1);
    ++this.formRevision;
    this.view.set('form');
    this.selectedProvider.set(entry);
    this.endpoint.set(stored.profile.endpoint);
    this.resource.set(stored.profile.resource);
    this.manualTables.set(
      stored.profile.schema.tables.map((table) => ({
        name: table.name,
        fields: table.fields.join(', '),
      })),
    );
    this.discoveredTables.set([]);
    this.credentialPresence.set({});
    // The saved contract is non-secret, so its identity, native key class and
    // explicit guarantee are restored; the Test success is not, and credentials
    // must be re-entered.
    const configured = stored.profile.configuredMetadata;
    this.identityColumn.set(configured?.identity.column ?? '');
    this.identityType.set(
      configured?.kind === 'libsql-known-relation' ? configured.identity.type : '',
    );
    this.identityGuaranteed.set(!!configured);
    this.tested.set(false);
    this.profileId.set(stored.profile.id);
    this.expectedRevision.set(stored.revision);
    this.createdAt.set(stored.profile.createdAt);
    this.previousProfile.set(stored.profile);
    this.reopening.set(true);
    this.localError.set(undefined);
    this.deleteCandidate.set(undefined);
  }

  backToSources(): void {
    this.cancelOwnedWork();
    this.clearCredentials();
    this.formGeneration.update((value) => value + 1);
    ++this.formRevision;
    this.view.set('sources');
    this.selectedProvider.set(undefined);
    this.identityColumn.set('');
    this.identityType.set('');
    this.identityGuaranteed.set(false);
    this.tested.set(false);
    this.localError.set(undefined);
  }

  endpointChanged(value: string | null | undefined): void {
    this.endpoint.set(typeof value === 'string' ? value : '');
    ++this.formRevision;
    // The endpoint identifies the database the owner guaranteed, so a new
    // address invalidates that guarantee as well as any Test success.
    this.invalidateConfiguredGuarantee();
    this.resetTest();
  }

  resourceChanged(value: string | null | undefined): void {
    this.advanceForm();
    this.resource.set(typeof value === 'string' ? value.trim() : '');
    // A different relation is a different guarantee and a different test.
    this.invalidateConfiguredGuarantee();
    if (this.configuredProvider()) this.tested.set(false);
  }

  credentialChanged(id: string, value: string | null | undefined): void {
    this.credentials = { ...this.credentials, [id]: typeof value === 'string' ? value : '' };
    this.credentialPresence.update((current) => ({
      ...current,
      [id]: !!(typeof value === 'string' ? value.trim() : ''),
    }));
    ++this.formRevision;
    this.resetTest();
  }

  manualTableName(index: number, value: string | null | undefined): void {
    const text = typeof value === 'string' ? value : '';
    this.advanceForm();
    this.manualTables.update((tables) =>
      Object.freeze(
        tables.map((table, at) => (at === index ? { ...table, name: text } : table)),
      ),
    );
  }

  manualTableFields(index: number, value: string | null | undefined): void {
    const text = typeof value === 'string' ? value : '';
    this.advanceForm();
    this.manualTables.update((tables) =>
      Object.freeze(
        tables.map((table, at) => (at === index ? { ...table, fields: text } : table)),
      ),
    );
    if (!this.configuredProvider()) return;
    // Removing the selected identity from the columns breaks the contract; any
    // column edit still invalidates the access Test that preceded it.
    const identity = this.identityColumn();
    if (identity && !this.configuredFields().includes(identity)) {
      this.identityColumn.set('');
      this.identityType.set('');
      this.identityGuaranteed.set(false);
    }
    this.tested.set(false);
  }

  addManualTable(): void {
    // A configured provider has exactly one known relation: no second table.
    if (this.configuredProvider()) return;
    this.advanceForm();
    this.manualTables.update((tables) => Object.freeze([...tables, { name: '', fields: '' }]));
  }

  removeManualTable(index: number): void {
    if (this.configuredProvider()) return;
    this.advanceForm();
    this.manualTables.update((tables) =>
      Object.freeze(tables.filter((_, at) => at !== index)),
    );
  }

  /** Selects the identity column from the typed columns; invalidates the old contract. */
  identityColumnChanged(value: unknown): void {
    this.advanceForm();
    this.identityColumn.set(typeof value === 'string' ? value.trim() : '');
    this.invalidateConfiguredGuarantee();
    this.tested.set(false);
  }

  /**
   * The owner's native storage class for a configured SQL identity. It is a
   * separate declaration from the uniqueness guarantee, so changing either one
   * invalidates the access Test that preceded it.
   */
  identityTypeChanged(value: unknown): void {
    this.advanceForm();
    const declared = typeof value === 'string' ? value.trim() : '';
    const allowed = this.configuredSpec()?.identityTypes ?? [];
    this.identityType.set(
      allowed.includes(declared as BrowserProviderKeyType)
        ? (declared as BrowserProviderKeyType)
        : '',
    );
    this.invalidateConfiguredGuarantee();
    this.tested.set(false);
  }

  /** The owner's explicit UNIQUE + NOT NULL statement for this identity column. */
  identityGuaranteeChanged(checked: boolean): void {
    this.advanceForm();
    this.identityGuaranteed.set(checked === true);
    this.tested.set(false);
  }

  selectDiscoveredResource(resource: string): void {
    this.advanceForm();
    const found = this.discovery()?.find((item) => item.resource === resource);
    this.resource.set(resource);
    this.discoveredTables.set(found ? this.tablesFor(found) : []);
  }

  toggleTable(index: number, checked: boolean): void {
    this.advanceForm();
    this.discoveredTables.update((tables) =>
      Object.freeze(
        tables.map((table, at) =>
          at === index
            ? {
                ...table,
                enabled: checked,
                fields: checked && !table.fields.length ? table.available : table.fields,
              }
            : table,
        ),
      ),
    );
  }

  selectFields(index: number, value: unknown): void {
    this.advanceForm();
    const values = Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : typeof value === 'string'
        ? [value]
        : [];
    this.discoveredTables.update((tables) =>
      Object.freeze(
        tables.map((table, at) =>
          at === index ? { ...table, fields: Object.freeze([...values]) } : table,
        ),
      ),
    );
  }

  async test(): Promise<void> {
    const entry = this.selectedProvider();
    const scope = this.scopeValue;
    const owner = this.dialogOwner;
    const revision = this.formRevision;
    if (!entry || !scope || !owner || !this.isLive(owner, revision) || !this.canTest())
      return;
    this.tested.set(false);
    const configuredMetadata = this.configuredMetadata();
    const succeeded = await this.coordinator.testConnection(
      scope,
      entry.id,
      this.endpoint(),
      this.credentialsSnapshot(),
      owner,
      this.configuredProvider() && configuredMetadata
        ? {
            resource: this.resource(),
            schema: this.schema(),
            configuredMetadata,
          }
        : undefined,
    );
    if (!this.isLive(owner, revision)) return;
    if (succeeded && this.selectedProvider()?.id === entry.id) this.tested.set(true);
  }

  async discover(): Promise<void> {
    const entry = this.selectedProvider();
    const scope = this.scopeValue;
    const owner = this.dialogOwner;
    const revision = this.formRevision;
    if (!entry || !scope || !owner || !this.isLive(owner, revision) || !this.canDiscover())
      return;
    const resources = await this.coordinator.discover(
      scope,
      entry.id,
      this.endpoint(),
      this.credentialsSnapshot(),
      owner,
    );
    if (!this.isLive(owner, revision)) return;
    if (!resources || this.selectedProvider()?.id !== entry.id) return;
    if (resources.length) this.selectDiscoveredResource(resources[0].resource);
  }

  async connect(): Promise<void> {
    const entry = this.selectedProvider();
    const scope = this.scopeValue;
    const schema = this.schema();
    const owner = this.dialogOwner;
    const revision = this.formRevision;
    if (
      !entry ||
      !scope ||
      !schema ||
      !owner ||
      !this.isLive(owner, revision) ||
      !this.canConnect()
    )
      return;
    const profileId = this.profileId();
    const previous = this.previousProfile();
    const configuredMetadata = this.configuredMetadata();
    const connection = await this.coordinator.connect(
      scope,
      {
        providerId: entry.id,
        endpoint: this.endpoint(),
        credentials: this.credentialsSnapshot(),
        resource: this.resource(),
        schema,
        ...(configuredMetadata ? { configuredMetadata } : {}),
        ...(profileId ? { profileId, expectedRevision: this.expectedRevision() } : {}),
        ...(this.createdAt() ? { createdAt: this.createdAt() } : {}),
        ...(previous ? { previous } : {}),
      },
      owner,
    );
    if (!connection) return;
    if (!this.isLive(owner, revision)) {
      // The dialog changed shape (or was closed) before it could deliver this
      // connection. Do not leave that runtime unaccepted.
      await this.coordinator.discardConnection(connection);
      return;
    }
    this.finish(connection);
  }

  async disconnectSaved(stored: StoredBrowserProviderProfile): Promise<void> {
    const scope = this.scopeValue;
    const owner = this.dialogOwner;
    if (!scope || !owner || !this.isLive(owner, this.formRevision)) return;
    await this.coordinator.disconnectProfile(scope, stored.profile.id, owner);
  }

  armDelete(profileId: string): void {
    this.deleteCandidate.set(
      this.deleteCandidate() === profileId ? undefined : profileId,
    );
  }

  async confirmDelete(stored: StoredBrowserProviderProfile): Promise<void> {
    const scope = this.scopeValue;
    const owner = this.dialogOwner;
    const revision = this.formRevision;
    if (!scope || !owner || !this.isLive(owner, revision)) return;
    await this.coordinator.removeProfile(scope, stored, owner);
    if (!this.isLive(owner, revision)) return;
    if (this.profileId() === stored.profile.id) {
      this.clearCredentials();
      this.tested.set(false);
    }
    this.deleteCandidate.set(undefined);
  }

  cancel(): void {
    // End this dialog's lifetime and form epoch synchronously, before Ionic's
    // asynchronous dismissal. A delayed discovery or connect then finds no
    // owner to publish into, and a committed runtime is still untouched.
    this.endOwnedLifetime();
    this.dismissOwnedModal(undefined, 'cancel');
  }

  private finish(connection: BrowserProviderConnection): void {
    // A successful confirm has no pending work left to fence; the page accepts
    // this connection when Ionic reports the dismissal.
    this.clearCredentials();
    this.dismissOwnedModal(connection, 'confirm');
  }

  /** Ends the owned lifetime and bumps the form epoch in one synchronous step. */
  private endOwnedLifetime(): void {
    ++this.formRevision;
    const owner = this.dialogOwner;
    this.dialogOwner = undefined;
    this.clearCredentials();
    if (owner) this.coordinator.releaseOwner(owner);
  }

  private resetTest(): void {
    this.tested.set(false);
    this.cancelOwnedWork();
  }

  /** A changed endpoint, relation or identity is no longer the guaranteed one. */
  private invalidateConfiguredGuarantee(): void {
    if (this.configuredProvider()) this.identityGuaranteed.set(false);
  }

  /**
   * Starts a new form epoch. With no completed discovery list there is nothing
   * to keep, so a full owned cancel also invalidates an in-flight beginScope
   * continuation. With a published list the edit is changing that selection, so
   * only pending work stops and the list stays selectable.
   */
  private advanceForm(): void {
    if (this.discovery() === undefined) this.cancelOwnedWork();
    else this.cancelPendingWork();
    ++this.formRevision;
  }

  /** Drops an already published discovery along with pending owned work. */
  private cancelOwnedWork(): void {
    if (this.dialogOwner) this.coordinator.cancel(this.dialogOwner);
  }

  private cancelPendingWork(): void {
    if (this.dialogOwner) this.coordinator.cancelPending(this.dialogOwner);
  }

  /** True while this dialog still owns its form revision and coordinator lifetime. */
  private isLive(owner: BrowserProviderDialogOwner, revision: number): boolean {
    return (
      owner === this.dialogOwner &&
      revision === this.formRevision &&
      this.coordinator.isOwnerCurrent(owner)
    );
  }

  private dismissOwnedModal(data: unknown, role: string): void {
    this.dismissModal(data, role, this.modalId);
  }

  private tablesFor(
    resource: BrowserProviderDiscoveredResource,
  ): readonly DiscoveredTable[] {
    return Object.freeze(
      resource.schema.tables.map((table) =>
        Object.freeze({
          name: table.name,
          available: Object.freeze([...table.fields]),
          fields: Object.freeze([...table.fields]),
          enabled: true,
        }),
      ),
    );
  }

  private credentialsSnapshot(): BrowserProviderCredentials {
    return Object.freeze({ ...this.credentials });
  }

  private clearCredentials(): void {
    this.credentials = {};
    this.credentialPresence.set({});
  }
}
