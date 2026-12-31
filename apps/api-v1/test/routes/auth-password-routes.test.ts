import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { authenticationRequired } from '@shared-server/http/request-auth-service.ts';
import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import { registerAuthPasswordRoutes } from '../../src/routes/auth/register-auth-password-routes.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';

type ChangePasswordInput = Parameters<AppAuthInboxService['changePassword']>[0];

const PASSWORDS = { currentPassword: 'the first password', newPassword: 'the second password' };
const REPLACED = { username: 'Player', endedSessionCount: 1 };

/** Each test has its own account and address, because the limits hold for the whole process. */
function createApp(account: string | null) {
    const changes: ChangePasswordInput[] = [];
    const app = createTracedApiTestApp();
    const session: IssuedAuthSession = {
        clientId: account ?? '',
        username: 'Player',
        sessionId: 'test-session',
        accessToken: 'test-token',
        issuedAtEpochMs: 1,
        expiresAtEpochMs: 30_000
    };
    registerAuthPasswordRoutes(app, {
        rateLimits: { windowMs: 60_000, loginUsername: 2 },
        requireApiAuthSession: async () => {
            if (account === null) {
                throw authenticationRequired('Sign in first');
            }
            return session;
        },
        accounts: {
            changePassword: async (input) => {
                changes.push(input);
                return Either.ofRight(REPLACED);
            }
        }
    });
    const post = async (operation: string, body: object) =>
        await app.request(`/api/auth/password/${operation}/requests/request-00000000000001`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        });
    return { changes, post, session };
}

test('a signed-in player changes their own password', async () => {
    const { changes, post, session } = createApp('change-player');

    const response = await post('change', PASSWORDS);

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), REPLACED);
    assert.equal(changes.length, 1);
    const [{ traceId: _traceId, ...change }] = changes;
    assert.deepEqual(change, { requestId: 'request-00000000000001', session, ...PASSWORDS });
});

test('a change without a session or without both passwords is refused before it reaches the account', async () => {
    const guest = createApp(null);
    assert.equal((await guest.post('change', PASSWORDS)).status, 401);

    const player = createApp('change-incomplete');
    for (const body of [{}, { currentPassword: 'one' }, { newPassword: 'two' }, { ...PASSWORDS, newPassword: 7 }]) {
        assert.equal((await player.post('change', body)).status, 400, JSON.stringify(body));
    }
    assert.equal(guest.changes.length + player.changes.length, 0);
});

test('an account has as many attempts to change its password as a login', async () => {
    const { changes, post } = createApp('change-limited');

    const statuses = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
        statuses.push((await post('change', PASSWORDS)).status);
    }

    assert.deepEqual(statuses, [200, 200, 429]);
    assert.equal(changes.length, 2);
});
