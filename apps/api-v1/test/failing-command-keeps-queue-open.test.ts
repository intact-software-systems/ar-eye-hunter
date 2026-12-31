import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { AuthSession } from '@shared/api/api-config.ts';

import { createPGliteTracedRallarServer, issueTracedTestSession, type PGliteTracedRallarServer } from './db/pglite-traced-rallar-test-runtime.ts';
import { waitUntil } from './wait-for.ts';

const FAILING_COMMAND_COUNT = 5;
/** Far beyond the test's own limits: a paused queue cannot reopen in time. */
const PAUSE_MS = 600_000;

test('a queue stays open for the next command after a failure that is not the server\'s', async () => {
    const server = await createPGliteTracedRallarServer({ topology: { queueResilience: { openDurationMs: PAUSE_MS } } });
    try {
        await refuseEventsOfRefusedRooms(server);
        const session = await issueTracedTestSession(server.rallar.runtime, 'room-owner');
        const pending: Promise<Response>[] = [];
        for (let index = 0; index < FAILING_COMMAND_COUNT; index += 1) {
            pending.push(createRoom(server, session, `refused-${index}`));
            await waitUntil(`row ${index} to fail`, async () => (await readFailedRowCount(server)) > index);
        }

        const answer = await createRoom(server, session, 'accepted');

        assert.equal(answer.status, 201, await answer.text());
        assert.equal(await readFailedRowCount(server), FAILING_COMMAND_COUNT, 'the failing rows keep their own retries');
        await server.sql`drop trigger refuse_events on group_state_events`;
        await Promise.all(pending);
    }
    finally {
        await server.stop();
    }
}, 60_000);

async function refuseEventsOfRefusedRooms(server: PGliteTracedRallarServer): Promise<void> {
    await server.sql`
        create function refuse_events() returns trigger language plpgsql as $$
        begin raise exception 'refused' using errcode = '23514'; end $$
    `;
    await server.sql`
        create trigger refuse_events before insert on group_state_events
        for each row when (new.group_id like 'refused-%') execute function refuse_events()
    `;
}

async function readFailedRowCount(server: PGliteTracedRallarServer): Promise<number> {
    const [row] = await server.sql<{ count: number; }[]>`
        select count(*)::int as count from resource_inbox
        where ri_type_id = 'APP_INBOX' and ri_status in ('RETRY', 'RESERVED') and ri_attempts > 0
          and ri_resource like '%refused-%'
    `;
    return row?.count ?? 0;
}

async function createRoom(server: PGliteTracedRallarServer, session: AuthSession, groupId: string): Promise<Response> {
    return await server.app.request(
        `/api/state/apps/failing-commands/workspaces/test/groups/requests/${crypto.randomUUID()}`,
        {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                authorization: `Bearer ${session.accessToken}`,
                'x-client-id': session.clientId
            },
            body: JSON.stringify({
                groupId,
                displayName: groupId,
                kind: 'room',
                joinMode: 'open',
                createdByPrincipalId: session.clientId,
                actorPrincipalId: session.clientId
            })
        }
    );
}
