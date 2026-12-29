import { randomBytes } from 'node:crypto';

const origin = 'http://127.0.0.1:5385';
Object.assign(process.env, {
    RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
    RALLAR_STATE_STRICT_READ_AUTH: 'true',
    RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify(
        process.env.PLATFORM_DEMO === 'local'
            ? {
                'rallar-controller': {
                    workspaceId: 'demo',
                    defaultCapacity: 2,
                    maximumCapacity: 2,
                    lifetimeMs: 300000,
                    emptyReturnWindowMs: 60000,
                    creationLimit: 4,
                    creationWindowMs: 60000
                }
            }
            : {}
    ),
    RALLAR_HTTP_HOSTNAME: '127.0.0.1',
    PORT: '18385',
    RALLAR_API_BASE_URL: origin,
    RALLAR_WS_BASE_URL: origin.replace('http:', 'ws:'),
    CORS_ORIGINS: origin,
    RALLAR_AUTH_CREDENTIAL_SECRET: randomBytes(32).toString('hex'),
    RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: randomBytes(32).toString('hex')
});
