#!/usr/bin/env node
// Generates the Ed25519 key pair that signs DataTug web UI releases (spec: datatug/backstage
// spec/features/local-frontend-distribution, REQ:trust-model). The PRIVATE key is written to
// ~/.config/datatug/web-ui-signing/<key-id>.pem (mode 0600, never inside a repository) and is never printed. The
// PUBLIC key is printed for embedding in datatug-cli (pkg/webui/signing.go, trustedKeyBase64).
//
//   node tools/package-web-ui/generate-signing-key.mjs
//
// Then store the private key as the release secret (the founder runs this):
//   gh secret set DATATUG_WEB_UI_SIGNING_KEY -R datatug/datatug-apps < ~/.config/datatug/web-ui-signing/<key-id>.pem
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
// The raw 32-byte public key is the last 32 bytes of its SPKI DER encoding.
const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
const keyId = createHash('sha256').update(raw).digest('hex').slice(0, 16);
const dir = join(homedir(), '.config', 'datatug', 'web-ui-signing');
mkdirSync(dir, { recursive: true, mode: 0o700 });
const file = join(dir, `${keyId}.pem`);
if (existsSync(file)) {
  console.error(`generate-signing-key: ${file} already exists`);
  process.exit(1);
}
writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), {
  mode: 0o600,
  flag: 'wx',
});
console.log(`key id:     ${keyId}`);
console.log(`public key: ${raw.toString('base64')}`);
console.log(
  `private key written to ${file} (mode 0600); store it as the release secret with:`,
);
console.log(
  `  gh secret set DATATUG_WEB_UI_SIGNING_KEY -R datatug/datatug-apps < ${file}`,
);
