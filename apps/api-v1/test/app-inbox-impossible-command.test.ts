import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { JsonWireObject } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

import { createPGliteTracedRallarServer, issueTracedTestSession, type PGliteTracedRallarServer } from './db/pglite-traced-rallar-test-runtime.ts';

const LONG_SCOPE = `apps/${'a'.repeat(129)}/workspaces/main`;

interface ImpossibleCommand {
    readonly title: string;
    readonly topicId: string;
    readonly path: string;
    readonly body: JsonWireObject;
}

interface StoredCommand {
    readonly status: string;
    readonly attempts: number;
}

const IMPOSSIBLE_COMMANDS: readonly ImpossibleCommand[] = [
    {
        title: 'a room of an application id that is no route id',
        topicId: 'GROUP_CREATE',
        path: `/api/state/${LONG_SCOPE}/groups`,
        body: { groupId: 'room-1', displayName: 'Friday room', kind: 'room', joinMode: 'open' }
    },
    {
        title: 'a friend request to a name that is no Unicode text',
        topicId: 'app:rallar-friends:mutate',
        path: '/api/friends',
        body: { action: 'request', username: '\ud800' }
    }
];

for (const { title, topicId, path, body } of IMPOSSIBLE_COMMANDS) {
    test(`answers 400 to ${title} after one attempt`, async () => {
        const server = await createPGliteTracedRallarServer();
        try {
            const session = await issueTracedTestSession(server.rallar.runtime, 'alice');

            const response = await submit(server, session, { path, body });

            assert.equal(response.status, 400);
            assert.equal((await response.json()).code, 'app-inbox-malformed-command');
            assert.deepEqual(await readCommands(server, topicId), [{ status: 'NON_RETRYABLE', attempts: 1 }]);
        }
        finally {
            await server.stop();
        }
    }, 30_000);
}

async function submit(
    { app }: PGliteTracedRallarServer,
    session: AuthSession,
    { path, body }: Pick<ImpossibleCommand, 'path' | 'body'>
): Promise<Response> {
    return await app.request(`${path}/requests/${crypto.randomUUID()}`, {
        method: 'POST',
        headers: {
            authorization: `Bearer ${session.accessToken}`,
            'x-client-id': session.clientId,
            'content-type': 'application/json'
        },
        body: JSON.stringify(body)
    });
}

async function readCommands({ sql }: PGliteTracedRallarServer, topicId: string): Promise<StoredCommand[]> {
    const rows = await sql<StoredCommand[]>`
        select ri_status as status, ri_attempts as attempts from resource_inbox where ri_topic_id = ${topicId}
    `;
    return rows.map(({ status, attempts }) => ({ status, attempts }));
}
