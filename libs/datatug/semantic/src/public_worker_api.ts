// Pure packaged worker transport contract; no primary semantic/UI dependency.
export * from './contract';

/** App-owned mode only. Saved query definitions never configure transport. */
export const PUBLIC_OVDB_LOOPBACK_MODE = 'public-ovdb-loopback-v1' as const;
export type PublicOvdbDevTransport = typeof PUBLIC_OVDB_LOOPBACK_MODE;
