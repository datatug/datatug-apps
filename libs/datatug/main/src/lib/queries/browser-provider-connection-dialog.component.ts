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
} from './browser-provider-connection.service';
import type {
  BrowserProviderCredentials,
  BrowserProviderDiscoveredResource,
} from './browser-provider-factory';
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

  @Input({ required: true }) set scope(value: BrowserProviderScope) {
    this.scopeValue = value;
  }
  get scope(): BrowserProviderScope | undefined {
    return this.scopeValue;
  }

  readonly entries = this.catalog.list();
  readonly view = signal<DialogView>('sources');
  readonly formGeneration = signal(0);
  readonly selectedProvider = signal<BrowserProviderCatalogEntry | undefined>(undefined);
  readonly endpoint = signal('');
  readonly resource = signal('');
  readonly manualTables = signal<readonly ManualTable[]>([{ name: '', fields: '' }]);
  readonly discoveredTables = signal<readonly DiscoveredTable[]>([]);
  readonly credentialPresence = signal<Readonly<Record<string, boolean>>>({});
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

  readonly schema = computed<TugQLSchema | undefined>(() => {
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
      this.requiredCredentialsComplete() &&
      !this.stage(),
  );

  readonly canEnterManually = computed(
    () =>
      this.discoveryState() === 'unsupported' ||
      this.discoveryState() === 'failed' ||
      this.discovery() === undefined,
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
    // A dialog that a page context change made stale must not re-enter its old
    // scope and reset the shared coordinator away from the newer principal.
    if (scope && this.coordinator.isScopeCurrent(scope))
      void this.coordinator.loadProfiles(scope);
  }

  override ngOnDestroy(): void {
    this.clearCredentials();
    this.coordinator.cancel();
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
    this.coordinator.cancel();
    this.clearCredentials();
    this.formGeneration.update((value) => value + 1);
    this.view.set('form');
    this.selectedProvider.set(entry);
    this.endpoint.set('');
    this.resource.set('');
    this.manualTables.set([{ name: '', fields: '' }]);
    this.discoveredTables.set([]);
    this.credentialPresence.set({});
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
    this.coordinator.cancel();
    this.clearCredentials();
    this.formGeneration.update((value) => value + 1);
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
    this.coordinator.cancel();
    this.clearCredentials();
    this.formGeneration.update((value) => value + 1);
    this.view.set('sources');
    this.selectedProvider.set(undefined);
    this.tested.set(false);
    this.localError.set(undefined);
  }

  endpointChanged(value: string | null | undefined): void {
    this.endpoint.set(typeof value === 'string' ? value : '');
    this.resetTest();
  }

  resourceChanged(value: string | null | undefined): void {
    this.resource.set(typeof value === 'string' ? value.trim() : '');
  }

  credentialChanged(id: string, value: string | null | undefined): void {
    this.credentials = { ...this.credentials, [id]: typeof value === 'string' ? value : '' };
    this.credentialPresence.update((current) => ({
      ...current,
      [id]: !!(typeof value === 'string' ? value.trim() : ''),
    }));
    this.resetTest();
  }

  manualTableName(index: number, value: string | null | undefined): void {
    const text = typeof value === 'string' ? value : '';
    this.manualTables.update((tables) =>
      Object.freeze(
        tables.map((table, at) => (at === index ? { ...table, name: text } : table)),
      ),
    );
  }

  manualTableFields(index: number, value: string | null | undefined): void {
    const text = typeof value === 'string' ? value : '';
    this.manualTables.update((tables) =>
      Object.freeze(
        tables.map((table, at) => (at === index ? { ...table, fields: text } : table)),
      ),
    );
  }

  addManualTable(): void {
    this.manualTables.update((tables) => Object.freeze([...tables, { name: '', fields: '' }]));
  }

  removeManualTable(index: number): void {
    this.manualTables.update((tables) =>
      Object.freeze(tables.filter((_, at) => at !== index)),
    );
  }

  selectDiscoveredResource(resource: string): void {
    const found = this.discovery()?.find((item) => item.resource === resource);
    this.resource.set(resource);
    this.discoveredTables.set(found ? this.tablesFor(found) : []);
  }

  toggleTable(index: number, checked: boolean): void {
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
    if (!entry || !scope || !this.canTest()) return;
    this.tested.set(false);
    const succeeded = await this.coordinator.testConnection(
      scope,
      entry.id,
      this.endpoint(),
      this.credentialsSnapshot(),
    );
    if (succeeded && this.selectedProvider()?.id === entry.id) this.tested.set(true);
  }

  async discover(): Promise<void> {
    const entry = this.selectedProvider();
    const scope = this.scopeValue;
    if (!entry || !scope || !this.canDiscover()) return;
    const resources = await this.coordinator.discover(
      scope,
      entry.id,
      this.endpoint(),
      this.credentialsSnapshot(),
    );
    if (!resources || this.selectedProvider()?.id !== entry.id) return;
    if (resources.length) this.selectDiscoveredResource(resources[0].resource);
  }

  async connect(): Promise<void> {
    const entry = this.selectedProvider();
    const scope = this.scopeValue;
    const schema = this.schema();
    if (!entry || !scope || !schema || !this.canConnect()) return;
    const profileId = this.profileId();
    const previous = this.previousProfile();
    const connection = await this.coordinator.connect(scope, {
      providerId: entry.id,
      endpoint: this.endpoint(),
      credentials: this.credentialsSnapshot(),
      resource: this.resource(),
      schema,
      ...(profileId ? { profileId, expectedRevision: this.expectedRevision() } : {}),
      ...(this.createdAt() ? { createdAt: this.createdAt() } : {}),
      ...(previous ? { previous } : {}),
    });
    if (!connection) return;
    this.finish(connection);
  }

  async disconnectSaved(stored: StoredBrowserProviderProfile): Promise<void> {
    const scope = this.scopeValue;
    if (!scope) return;
    await this.coordinator.disconnectProfile(scope, stored.profile.id);
  }

  armDelete(profileId: string): void {
    this.deleteCandidate.set(
      this.deleteCandidate() === profileId ? undefined : profileId,
    );
  }

  async confirmDelete(stored: StoredBrowserProviderProfile): Promise<void> {
    const scope = this.scopeValue;
    if (!scope) return;
    await this.coordinator.removeProfile(scope, stored);
    if (this.profileId() === stored.profile.id) {
      this.clearCredentials();
      this.tested.set(false);
    }
    this.deleteCandidate.set(undefined);
  }

  cancel(): void {
    this.coordinator.cancel();
    this.clearCredentials();
    this.dismissModal(undefined, 'cancel');
  }

  private finish(connection: BrowserProviderConnection): void {
    this.clearCredentials();
    this.dismissModal(connection, 'confirm');
  }

  private resetTest(): void {
    this.tested.set(false);
    this.coordinator.cancel();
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
