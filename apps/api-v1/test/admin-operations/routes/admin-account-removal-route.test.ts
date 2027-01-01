import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { AccountRemovalService } from '@shared-server/rallar-system/account-removal/account-removal-service.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import { registerAdminAccountRemovalRoute } from '../../../src/admin-operations/register-admin-account-removal-route.ts';
import { createTracedApiTestApp } from '../../services/create-traced-api-test-app.ts';

const session: IssuedAuthSession = {
    clientId: 'admin',
    username: 'operator',
    sessionId: 'test-session',
    accessToken: 'test-token',
    issuedAtEpochMs: 1,
    expiresAtEpochMs: 30_000
};
const removed = {
    clientId: 'client-player',
    username: 'Player',
    endedSessionCount: 2,
    removedAtEpochMs: 10,
    historyKeptUntilEpochMs: 20,
    keptRooms: []
};

function createApp(clientId: string) {
    const received: AccountRemovalService.Input[] = [];
    const app = createTracedApiTestApp();
    registerAdminAccountRemovalRoute(app, {
        adminClientIds: ['admin'],
        requireApiAuthSession: () => Promise.resolve({ ...session, clientId }),
        removal: {
            remove: (input) => {
                received.push(input);
                return Promise.resolve(Either.ofRight(removed));
            }
        }
    });
    const post = async (body: Readonly<Record<string, string>>) =>
        await app.request('/api/admin/operations/accounts/remove/requests/request-00000000000001', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        });
    return { post, received };
}

test('an administrator removes an account after naming it twice', async () => {
    const { post, received } = createApp('admin');

    const response = await post({ username: 'Player', confirmUsername: 'Player' });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), removed);
    assert.deepEqual(
        received.map(({ requestId, username, confirmUsername, administrator }) => ({
            requestId,
            username,
            confirmUsername,
            administrator: administrator.clientId
        })),
        [{
            requestId: 'request-00000000000001',
            username: 'Player',
            confirmUsername: 'Player',
            administrator: 'admin'
        }]
    );
});

test('a removal without its confirmation or from another caller never starts', async () => {
    const administrator = createApp('admin');
    const player = createApp('player');

    assert.equal((await administrator.post({ username: 'Player' })).status, 400);
    assert.equal((await player.post({ username: 'Player', confirmUsername: 'Player' })).status, 403);

    assert.deepEqual([...administrator.received, ...player.received], []);
});
