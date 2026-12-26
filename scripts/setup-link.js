// Makes a new one-time landlord setup link and stores only its hash in api/_lib/setup.js.
// Usage: npm run setup-link -- https://your-site.example
import { readFileSync, writeFileSync } from 'node:fs';
import { hashToken, newToken } from '../api/_lib/auth.js';

const file = new URL('../api/_lib/setup.js', import.meta.url);
const token = newToken();
writeFileSync(file, readFileSync(file, 'utf8').replace(/\|\| '[^']*'/, `|| '${hashToken(token)}'`));
console.log(`${(process.argv[2] || 'http://localhost:8000').replace(/\/$/, '')}/#/setup/${token}`);
console.log('Commit and deploy api/_lib/setup.js, then open the link. Keep the link private.');
