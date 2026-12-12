import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const origin = new URL(process.env.FJORDFALL_ORIGIN || 'http://127.0.0.1:5181').origin;
const server = spawn('bun', ['--no-env-file', 'run', 'apps/api-v1/src/main.ts'], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    stdio: 'inherit',
    env: {
        ...process.env,
        RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON: JSON.stringify([{
            applicationId: 'fjordfall',
            workspaceId: 'default',
            documentType: 'fjordfall',
            scope: 'room',
            rollout: 'production'
        }]),
        RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
        RALLAR_HTTP_HOSTNAME: '127.0.0.1',
        PORT: process.env.FJORDFALL_API_PORT || '18189',
        RALLAR_API_BASE_URL: origin,
        RALLAR_WS_BASE_URL: origin.replace(/^http/, 'ws'),
        CORS_ORIGINS: origin,
        RALLAR_AUTH_CREDENTIAL_SECRET: randomBytes(32).toString('hex'),
        RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: randomBytes(32).toString('hex')
    }
});
server.on('exit', (code) => {
    process.exitCode = code ?? 1;
});
process.on('SIGTERM', () => server.kill('SIGTERM'));
process.on('SIGINT', () => server.kill('SIGINT'));
