import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { authenticationRequired } from '@shared-server/http/request-auth-service.ts';
import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import { registerAuthPasswordRoutes } from '../../src/routes/auth/register-auth-password-routes.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';

type ChangePasswordInput = Parameters<AppAuthInboxService['changePassword']>[0];
type ResetPasswordInput = Parameters<AppAuthInboxService['resetPassword']>[0];

const PASSWORDS = { currentPassword: 'the first password', newPassword: 'the second password' };
const REPLACED = { username: 'Player', blocked: false, endedSessionCount: 1 };

/** Each test has its own account and address, because the limits hold for the whole process. */
function createApp(account: string | null) {
    const changes: ChangePasswordInput[] = [];
    const resets: ResetPasswordInput[] = [];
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
        rateLimits: { windowMs: 60_000, loginIp: 3, loginUsername: 2 },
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
            },
            resetPassword: async (input) => {
                resets.push(input);
                return Either.ofRight(REPLACED);
            }
        }
    });
    const address = `address-of-${account}`;
    const post = async (operation: string, body: object) =>
        await app.request(`/api/auth/password/${operation}/requests/request-00000000000001`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-forwarded-for': address },
            body: JSON.stringify(body)
        });
    return { changes, resets, post, session };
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

test('a player who forgot their password sets a new one with a code, without a session', async () => {
    const { resets, post } = createApp(null);
    const reset = { username: 'Player', code: 'ABCD-EFGH-JKMN-PQRS', newPassword: 'the second password' };

    const response = await post('reset', reset);

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), REPLACED);
    const [{ traceId: _traceId, ...received }] = resets;
    assert.deepEqual(received, { requestId: 'request-00000000000001', ...reset });
    assert.equal((await post('reset', { ...reset, code: undefined })).status, 400);
});

test('a code is as limited as a login, for each account and for each address', async () => {
    const { resets, post } = createApp('reset-limited');
    const attempt = async (username: string) => (await post('reset', { username, code: 'AAAA-AAAA-AAAA-AAAA', newPassword: 'the second password' })).status;

    assert.deepEqual([await attempt('player'), await attempt(' PLAYER'), await attempt('player')], [200, 200, 429]);
    assert.equal(await attempt('neighbour'), 429);
    assert.equal(resets.length, 2);
});
