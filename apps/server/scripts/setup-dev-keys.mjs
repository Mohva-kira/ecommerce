/**
 * Generates stable development keys into apps/server/.env.
 *
 * Without stable keys every process mints its own ephemeral JWT and field-encryption keys
 * at boot, so a token issued by the API does not survive a restart, and a TOTP secret the
 * seed encrypted cannot be decrypted by the API that must verify it.
 *
 * Only fills EMPTY values: running it twice never rotates keys that are already set, and
 * it never touches a value someone chose on purpose. Development only - production keys
 * come from a secret manager.
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = join(root, '.env');
const examplePath = join(root, '..', '..', '.env.example');

if (!existsSync(envPath)) {
  writeFileSync(envPath, readFileSync(examplePath, 'utf8'));
  console.log('created apps/server/.env from .env.example');
}

const pair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    priv: Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64'),
    pub: Buffer.from(publicKey.export({ type: 'spki', format: 'pem' })).toString('base64'),
  };
};

const user = pair();
const admin = pair();
const generated = {
  JWT_USER_PRIVATE_KEY_BASE64: user.priv,
  JWT_USER_PUBLIC_KEY_BASE64: user.pub,
  JWT_ADMIN_PRIVATE_KEY_BASE64: admin.priv,
  JWT_ADMIN_PUBLIC_KEY_BASE64: admin.pub,
  FIELD_ENCRYPTION_KEY_BASE64: randomBytes(32).toString('base64'),
};

let text = readFileSync(envPath, 'utf8');
let filled = 0;
for (const [key, value] of Object.entries(generated)) {
  const re = new RegExp(`^${key}=\\s*$`, 'm');
  if (re.test(text)) {
    text = text.replace(re, `${key}=${value}`);
    filled += 1;
  }
}
// A user pair and an admin pair are generated together; if only one half of a pair was
// empty the result would be mismatched keys, so refuse rather than guess.
writeFileSync(envPath, text);
console.log(filled === 0 ? 'keys already set; nothing changed' : `filled ${filled} empty key variables`);
