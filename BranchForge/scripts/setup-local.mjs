import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const prod = process.argv.includes('--production');
const target = prod ? '.env.production' : '.env';
if (existsSync(target)) {
  console.error(`${target} already exists. Kept your existing settings and secrets unchanged.`);
  process.exit(1);
}
const key = () => randomBytes(48).toString('hex');
const previous = path.resolve('../../BranchForge-Updated/BranchForge/.branchforge-storage');
const local = path.resolve('.branchforge-storage');
const storage = prod ? '/data/storage' : (process.argv[2] ? path.resolve(process.argv[2]) :
  existsSync(path.join(previous, 'repos')) ? previous : local);
if (!prod && !process.argv[2] && existsSync(path.join(previous,'repos')) && existsSync(path.join(local,'repos')) && local !== previous) {
  throw new Error('Two object stores found. Pass the intended absolute storage path after npm run setup:local --');
}
writeFileSync(target, `NODE_ENV=${prod ? 'production' : 'development'}
PORT=4000
MONGODB_URI=mongodb://${prod ? 'mongo' : '127.0.0.1'}:27017/branchforge
JWT_ACCESS_SECRET=${key()}
JWT_REFRESH_SECRET=${key()}
ACCESS_TOKEN_TTL=15m
REFRESH_TOKEN_TTL_DAYS=7
COOKIE_SECURE=${prod}
COOKIE_SAMESITE=${prod ? 'strict' : 'lax'}
FORGE_STORAGE_ROOT='${storage.replaceAll('\\','/')}'
MAX_OBJECT_BYTES=10485760
MAX_REPO_BYTES=262144000
CORS_ORIGIN=${prod ? '' : 'http://localhost:5173,http://127.0.0.1:5173'}
LOG_LEVEL=info
EMAIL_VERIFICATION=true
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
`, { flag: 'wx', mode: 0o600 });
console.log(`Created ${target}. Storage: ${storage}. Fill in SMTP_USER, SMTP_PASS and SMTP_FROM${prod ? ' and CORS_ORIGIN' : ''} locally.`);
