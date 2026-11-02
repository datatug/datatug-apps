import type {
  BrowserProviderCapabilities,
  BrowserProviderConfiguredMetadataKind,
  BrowserProviderCredentialField,
  BrowserProviderResourceMetadata,
} from '@datatug/browser-provider';

/**
 * The user-facing half of a provider: everything the catalog/choice list may
 * render without importing a vendor adapter or its factory module.
 *
 * This file must keep type-only references to the seam so listing providers
 * never pulls a vendor SDK into the entry bundle.
 */
export interface BrowserProviderDefinition {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly credentials: readonly BrowserProviderCredentialField[];
  readonly resource: BrowserProviderResourceMetadata;
  readonly capabilities?: BrowserProviderCapabilities;
  readonly discovery?: 'resources';
  readonly configuredMetadata?: BrowserProviderConfiguredMetadataKind;
}

export const couchDbBrowserProviderDefinition: BrowserProviderDefinition =
  Object.freeze({
    id: 'couchdb',
    title: 'CouchDB',
    summary:
      'Read existing Apache CouchDB documents in this browser. Enter the address of one database; only that database and its one collection are read, and ordered queries use an existing complete JSON index. Credentials stay in this page session.',
    credentials: Object.freeze([
      Object.freeze({
        id: 'username',
        label: 'Username',
        secret: false,
        required: false,
        placeholder: 'Optional with a bearer token',
      }),
      Object.freeze({
        id: 'password',
        label: 'Password',
        secret: true,
        required: false,
      }),
      Object.freeze({
        id: 'bearer',
        label: 'Bearer token',
        secret: true,
        required: false,
        placeholder: 'Takes precedence over username and password',
      }),
    ]),
    resource: Object.freeze({
      resourceLabel: 'Collection',
      tableLabel: 'Collection',
      fieldLabel: 'Field',
      resourcePlaceholder: 'The database name, for example app',
    }),
    discovery: 'resources',
    capabilities: Object.freeze({
      structuredTugQL: true,
      pagination: 'cursor',
      maxLimit: 1000,
    }),
  });

export const postgrestBrowserProviderDefinition: BrowserProviderDefinition =
  Object.freeze({
    id: 'postgrest',
    title: 'PostgREST (OpenAPI metadata)',
    summary:
      'Read exposed PostgREST tables. PostgREST-only: it uses the role’s OpenAPI metadata and offers relations with a readable field list and one declared id. Use the separate Supabase provider for a known table whose metadata the gateway hides. Use a publishable key and user token, never service keys.',
    credentials: Object.freeze([
      Object.freeze({
        id: 'apiKey',
        label: 'Publishable (anon) API key',
        secret: false,
        required: true,
        placeholder: 'sb_publishable_… or the anon JWT',
      }),
      Object.freeze({
        id: 'bearer',
        label: 'User access token (bearer)',
        secret: true,
        required: true,
        placeholder: 'The signed-in user’s token',
      }),
    ]),
    resource: Object.freeze({
      resourceLabel: 'Table',
      tableLabel: 'Table',
      fieldLabel: 'Column',
      resourcePlaceholder: 'The relation name, for example orders',
    }),
    discovery: 'resources',
    capabilities: Object.freeze({
      structuredTugQL: true,
      pagination: 'cursor',
      maxLimit: 1000,
    }),
  });

export const supabaseBrowserProviderDefinition: BrowserProviderDefinition =
  Object.freeze({
    id: 'supabase',
    title: 'Supabase (configured table)',
    summary:
      'Read one known Supabase/PostgREST table when the gateway hides API metadata. Name the table and columns, and confirm the owner guarantees a UNIQUE, NOT NULL identity. No discovery; use a publishable key and user token, never a server key.',
    credentials: Object.freeze([
      Object.freeze({
        id: 'apiKey',
        label: 'Publishable (anon) API key',
        secret: false,
        required: true,
        placeholder: 'sb_publishable_… or the anon JWT',
      }),
      Object.freeze({
        id: 'bearer',
        label: 'User access token (bearer)',
        secret: true,
        required: true,
        placeholder: 'The signed-in user’s token',
      }),
    ]),
    resource: Object.freeze({
      resourceLabel: 'Table',
      tableLabel: 'Table',
      fieldLabel: 'Column',
      resourcePlaceholder: 'The exposed relation name, for example orders',
    }),
    configuredMetadata: 'postgrest-known-relation',
    capabilities: Object.freeze({
      structuredTugQL: true,
      pagination: 'cursor',
      maxLimit: 1000,
    }),
  });

export const libsqlBrowserProviderDefinition: BrowserProviderDefinition =
  Object.freeze({
    id: 'libsql',
    title: 'libSQL / Turso protocol (native table)',
    summary:
      'Read one known existing SQLite/libSQL table through the Hrana v3 HTTP protocol. Name the table, ordered columns, identity and its real storage class, and confirm the owner guarantees UNIQUE and NOT NULL. Read-only; no discovery, no SQL editor.',
    credentials: Object.freeze([
      Object.freeze({
        id: 'token',
        label: 'Read-only bearer token',
        secret: true,
        required: true,
        placeholder: 'A short-lived reader token (a: "ro")',
      }),
    ]),
    resource: Object.freeze({
      resourceLabel: 'Table',
      tableLabel: 'Table',
      fieldLabel: 'Column',
      resourcePlaceholder: 'The existing table or view name, for example items',
    }),
    configuredMetadata: 'libsql-known-relation',
    capabilities: Object.freeze({
      structuredTugQL: true,
      pagination: 'cursor',
      maxLimit: 1000,
    }),
  });
