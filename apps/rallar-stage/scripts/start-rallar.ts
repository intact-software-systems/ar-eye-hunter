import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { SHOW_TOPIC_ID } from '../src/show/show-topic.ts';
import { API_PORT, PAGE_ORIGIN } from './local-addresses.ts';

const api = spawn('bun', ['--no-env-file', 'run', 'apps/api-v1/src/main.ts'], {
    cwd: fileURLToPath(new URL('../../../', import.meta.url)),
    stdio: 'inherit',
    env: {
        ...process.env,
        RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
        RALLAR_HTTP_HOSTNAME: '127.0.0.1',
        PORT: String(API_PORT),
        RALLAR_API_BASE_URL: PAGE_ORIGIN,
        RALLAR_WS_BASE_URL: PAGE_ORIGIN.replace(/^http/u, 'ws'),
        RALLAR_GRANTED_WS_TOPICS_JSON: JSON.stringify([
            { topicId: SHOW_TOPIC_ID, fanout: 'outbox', serverProducerIds: [] }
        ]),
        CORS_ORIGINS: PAGE_ORIGIN,
        RALLAR_AUTH_CREDENTIAL_SECRET: randomBytes(32).toString('hex'),
        RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: randomBytes(32).toString('hex')
    }
});
api.on('error', (error) => {
    console.error(error.message);
    process.exitCode = 1;
});
api.on('exit', (code) => {
    process.exitCode = code ?? 1;
});
process.on('SIGTERM', () => api.kill('SIGTERM'));
process.on('SIGINT', () => api.kill('SIGINT'));
