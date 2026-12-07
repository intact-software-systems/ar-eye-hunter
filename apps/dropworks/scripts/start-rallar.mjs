import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const registration = JSON.parse(readFileSync(new URL('../config/rallar.json', import.meta.url), 'utf8'));
const origin = new URL(process.env.DROPWORKS_PUBLIC_ORIGIN || 'http://127.0.0.1:4176').origin;
const api = spawn('bun', ['--no-env-file', 'run', 'apps/api-v1/src/main.ts'], {
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    stdio: 'inherit',
    env: {
        ...process.env, RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory', RALLAR_HTTP_HOSTNAME: '127.0.0.1',
        PORT: process.env.DROPWORKS_API_PORT || '18086',
        RALLAR_API_BASE_URL: origin, RALLAR_WS_BASE_URL: origin.replace(/^http/, 'ws'),
        RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify(registration.temporaryRoomPoliciesByApplication),
        RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON: JSON.stringify([
            ...registration.documentTypePolicies, { documentType: '*', rollout: 'disabled' }
        ]),
        CORS_ORIGINS: origin, RALLAR_AUTH_CREDENTIAL_SECRET: randomBytes(32).toString('hex'),
        RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: randomBytes(32).toString('hex')
    }
});
api.on('error', error => { console.error(error.message); process.exitCode = 1; });
api.on('exit', code => { process.exitCode = code ?? 1; });
process.on('SIGTERM', () => api.kill('SIGTERM'));
process.on('SIGINT', () => api.kill('SIGINT'));
