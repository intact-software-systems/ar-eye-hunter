import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import { registerAdminAccountRoutes } from '../../../src/admin-operations/register-admin-account-routes.ts';
import { createTracedApiTestApp } from '../../services/create-traced-api-test-app.ts';

type SetAccountAccessInput = Parameters<AppAuthInboxService['setAccountAccess']>[0];
type IssuePasswordResetInput = Parameters<AppAuthInboxService['issuePasswordReset']>[0];

const session: IssuedAuthSession = {
    clientId: 'admin',
    username: 'operator',
    sessionId: 'test-session',
    accessToken: 'test-token',
    issuedAtEpochMs: 1,
    expiresAtEpochMs: 30_000
};

const ISSUED_RESET = {
    clientId: 'client-player',
    username: 'Player',
    code: 'ABCD-EFGH-JKMN-PQRS',
    expiresAtEpochMs: 3_600_000
};

function createApp(clientId: string) {
    const received: SetAccountAccessInput[] = [];
    const resets: IssuePasswordResetInput[] = [];
    const app = createTracedApiTestApp();
    registerAdminAccountRoutes(app, {
        adminClientIds: ['admin'],
        requireApiAuthSession: () => Promise.resolve({ ...session, clientId }),
        accounts: {
            setAccountAccess: (input) => {
                received.push(input);
                return Promise.resolve(Either.ofRight({
                    clientId: 'client-player',
                    username: 'Player',
                    blocked: input.status === 'disabled',
                    endedSessionCount: 1
                }));
            },
            issuePasswordReset: (input) => {
                resets.push(input);
                return Promise.resolve(Either.ofRight(ISSUED_RESET));
            }
        }
    });
    const post = async (operation: 'block' | 'unblock' | 'password-reset', body: Readonly<Record<string, string | number | undefined>>) =>
        await app.request(`/api/admin/operations/accounts/${operation}/requests/request-00000000000001`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        });
    return { post, received, resets };
}

test('an administrator blocks and unblocks an account by username or client id', async () => {
    const { post, received } = createApp('admin');

    const blocked = await post('block', { username: '  PLAYER ' });
    assert.equal(blocked.status, 200);
    assert.deepEqual(await blocked.json(), {
        clientId: 'client-player',
        username: 'Player',
        blocked: true,
        endedSessionCount: 1
    });
    assert.equal((await post('unblock', { clientId: 'client-player' })).status, 200);

    assert.deepEqual(
        received.map(({ requestId, status, target, administrator }) => ({
            requestId,
            status,
            target,
            administrator: administrator.clientId
        })),
        [
            {
                requestId: 'request-00000000000001',
                status: 'disabled',
                target: { kind: 'username', normalizedUsername: 'player' },
                administrator: 'admin'
            },
            {
                requestId: 'request-00000000000001',
                status: 'active',
                target: { kind: 'client-id', clientId: 'client-player' },
                administrator: 'admin'
            }
        ]
    );
});

test('a caller who is no administrator and an unclear account are refused before anything is queued', async () => {
    const player = createApp('player');
    assert.equal((await player.post('block', { username: 'player' })).status, 403);
    assert.equal(player.received.length, 0);

    const admin = createApp('admin');
    for (const body of [{}, { username: '' }, { username: 7 }, { username: 'player', clientId: 'client-player' }]) {
        assert.equal((await admin.post('block', body)).status, 400, JSON.stringify(body));
    }
    assert.equal(admin.received.length, 0);
});

test('an administrator gets a code for a player who forgot their password', async () => {
    const { post, resets } = createApp('admin');

    const response = await post('password-reset', { username: ' PLAYER ' });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), ISSUED_RESET);
    assert.deepEqual(resets.map(({ target, administrator }) => [target, administrator.clientId]), [
        [{ kind: 'username', normalizedUsername: 'player' }, 'admin']
    ]);

    const player = createApp('player');
    assert.equal((await player.post('password-reset', { username: 'player' })).status, 403);
    assert.equal(player.resets.length, 0);
});
