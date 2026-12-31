import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const origin = new URL(process.env.FJORDFALL_ORIGIN || 'http://127.0.0.1:5181').origin;
const durable = process.env.FJORDFALL_STORAGE === 'postgres';
if (
    durable &&
    (!process.env.DATABASE_URL || !process.env.RALLAR_AUTH_CREDENTIAL_SECRET ||
        !process.env.RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET ||
        !process.env.RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS?.trim())
) {
    throw new Error(
        'Postgres needs a migrated DATABASE_URL, stable RALLAR_AUTH_CREDENTIAL_SECRET and RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET, and a RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS allowlist.'
    );
}
const scope = { applicationId: 'fjordfall', workspaceId: 'default', rollout: 'production' };
const server = spawn('bun', ['--no-env-file', 'run', 'apps/api-v1/src/main.ts'], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    stdio: 'inherit',
    env: {
        ...process.env,
        RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON: JSON.stringify([
            { ...scope, documentType: 'fjordfall', scope: 'room' },
            { ...scope, documentType: 'fjordfall-library', scope: 'principal' },
            { ...scope, documentType: 'fjordfall-copy', scope: 'app' }
        ]),
        RALLAR_API_CONFIGURATION_PROFILE: durable ? 'prod' : 'prod-in-memory',
        // A copy at home has no administrator to make accounts.
        AUTH_REGISTRATION_MODE: 'public',
        RALLAR_ICE_MODE: 'local',
        RALLAR_HTTP_HOSTNAME: '127.0.0.1',
        PORT: process.env.FJORDFALL_API_PORT || '18189',
        RALLAR_API_BASE_URL: origin,
        RALLAR_WS_BASE_URL: origin.replace(/^http/, 'ws'),
        CORS_ORIGINS: origin,
        ...(durable
            ? {}
            : {
                RALLAR_AUTH_CREDENTIAL_SECRET: randomBytes(32).toString('hex'),
                RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: randomBytes(32).toString('hex')
            })
    }
});
server.on('exit', (code) => {
    process.exitCode = code ?? 1;
});
process.on('SIGTERM', () => server.kill('SIGTERM'));
process.on('SIGINT', () => server.kill('SIGINT'));
