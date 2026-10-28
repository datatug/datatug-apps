import { Injectable, inject } from '@angular/core';
import type { BrowserProviderCapabilities } from './browser-provider-contract';
import {
  BROWSER_PROVIDER_CONFIGURED_METADATA_SPECS,
  BROWSER_PROVIDER_FACTORIES,
} from '@datatug/browser-provider';
import {
  type BrowserProviderConfiguredMetadataKind,
  type BrowserProviderCredentialField,
  type BrowserProviderFactory,
  type BrowserProviderResourceMetadata,
} from './browser-provider-factory';

export { BROWSER_PROVIDER_FACTORIES } from '@datatug/browser-provider';

const PROVIDER_ID = /^[a-z][a-z0-9-]{0,39}$/u;
const CREDENTIAL_ID = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/u;

/** Metadata the connection UI may render; no vendor implementation leaks here. */
export interface BrowserProviderCatalogEntry {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly credentials: readonly BrowserProviderCredentialField[];
  readonly resource: BrowserProviderResourceMetadata;
  readonly capabilities: BrowserProviderCapabilities;
  readonly discovery: 'resources' | 'none';
  /**
   * Present when Test/Connect need one known relation and an owner-guaranteed
   * identity. Such an entry offers no discovery action, so the form renders the
   * known-relation controls (derived from the kind's descriptor) instead of a
   * "find databases" action.
   */
  readonly configuredMetadata?: BrowserProviderConfiguredMetadataKind;
}

function validText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && !!value.trim() && value.length <= maximum;
}

function normalizeCredentialField(
  field: BrowserProviderCredentialField,
): BrowserProviderCredentialField {
  if (!field || typeof field !== 'object')
    throw new Error('A browser provider credential field is invalid.');
  if (
    typeof field.id !== 'string' ||
    !CREDENTIAL_ID.test(field.id) ||
    !validText(field.label, 120) ||
    typeof field.secret !== 'boolean' ||
    typeof field.required !== 'boolean' ||
    (field.placeholder !== undefined && !validText(field.placeholder, 200))
  )
    throw new Error('A browser provider credential field is invalid.');
  return Object.freeze({
    id: field.id,
    label: field.label,
    secret: field.secret,
    required: field.required,
    ...(field.placeholder ? { placeholder: field.placeholder } : {}),
  });
}

function normalizeResourceMetadata(
  resource: BrowserProviderResourceMetadata,
): BrowserProviderResourceMetadata {
  if (
    !resource ||
    typeof resource !== 'object' ||
    !validText(resource.resourceLabel, 60) ||
    !validText(resource.tableLabel, 60) ||
    !validText(resource.fieldLabel, 60) ||
    (resource.resourcePlaceholder !== undefined &&
      !validText(resource.resourcePlaceholder, 200))
  )
    throw new Error('A browser provider resource description is invalid.');
  return Object.freeze({
    resourceLabel: resource.resourceLabel,
    tableLabel: resource.tableLabel,
    fieldLabel: resource.fieldLabel,
    ...(resource.resourcePlaceholder
      ? { resourcePlaceholder: resource.resourcePlaceholder }
      : {}),
  });
}

function catalogEntry(factory: BrowserProviderFactory): BrowserProviderCatalogEntry {
  if (!factory || typeof factory !== 'object')
    throw new Error('A browser provider registration is invalid.');
  if (
    typeof factory.id !== 'string' ||
    !PROVIDER_ID.test(factory.id) ||
    !validText(factory.title, 120) ||
    !validText(factory.summary, 300)
  )
    throw new Error('A browser provider registration is invalid.');
  const credentials = factory.credentials.map(normalizeCredentialField);
  if (new Set(credentials.map((field) => field.id)).size !== credentials.length)
    throw new Error('A browser provider declares the same credential field twice.');
  if (
    factory.discovery !== undefined &&
    factory.discovery !== 'resources'
  )
    throw new Error('A browser provider discovery capability is invalid.');
  if (factory.discovery === 'resources' && typeof factory.discover !== 'function')
    throw new Error('A browser provider advertises discovery without a discovery call.');
  if (
    factory.configuredMetadata !== undefined &&
    !Object.hasOwn(
      BROWSER_PROVIDER_CONFIGURED_METADATA_SPECS,
      factory.configuredMetadata,
    )
  )
    throw new Error('A browser provider configured-metadata descriptor is invalid.');
  if (
    factory.configuredMetadata !== undefined &&
    (factory.discovery === 'resources' || typeof factory.discover === 'function')
  )
    throw new Error(
      'A browser provider with configured metadata must not advertise discovery.',
    );
  if (typeof factory.testConnection !== 'function' || typeof factory.connect !== 'function')
    throw new Error('A browser provider registration is missing its connection calls.');
  return Object.freeze({
    id: factory.id,
    title: factory.title,
    summary: factory.summary,
    credentials: Object.freeze(credentials),
    resource: normalizeResourceMetadata(factory.resource),
    capabilities: Object.freeze({ ...(factory.capabilities ?? {}) }),
    discovery: factory.discovery === 'resources' ? 'resources' : 'none',
    ...(factory.configuredMetadata
      ? { configuredMetadata: factory.configuredMetadata }
      : {}),
  });
}

/**
 * The installed provider factories for this build. Registrations are immutable
 * and validated once; a provider is only offered when the app explicitly
 * registers its factory. There are no preview flags and no fake production
 * providers here.
 */
@Injectable({ providedIn: 'root' })
export class BrowserProviderCatalog {
  private readonly factories = new Map<string, BrowserProviderFactory>();
  private readonly entries: readonly BrowserProviderCatalogEntry[];
  private readonly byId = new Map<string, BrowserProviderCatalogEntry>();

  constructor() {
    const registered = inject(BROWSER_PROVIDER_FACTORIES);
    if (!Array.isArray(registered))
      throw new Error('The browser provider registrations are invalid.');
    this.entries = Object.freeze(
      registered.map((factory) => {
        const entry = catalogEntry(factory);
        if (this.factories.has(entry.id))
          throw new Error(`The browser provider ${entry.id} is registered twice.`);
        this.factories.set(entry.id, factory);
        this.byId.set(entry.id, entry);
        return entry;
      }),
    );
  }

  list(): readonly BrowserProviderCatalogEntry[] {
    return this.entries;
  }

  entry(providerId: string): BrowserProviderCatalogEntry | undefined {
    return this.byId.get(providerId);
  }

  factory(providerId: string): BrowserProviderFactory | undefined {
    return this.factories.get(providerId);
  }
}
