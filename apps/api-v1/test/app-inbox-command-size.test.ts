import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { AuthSession } from '@shared/api/api-config.ts';

import { createPGliteTracedRallarServer, issueTracedTestSession, type PGliteTracedRallarServer } from './db/pglite-traced-rallar-test-runtime.ts';

/** Above the queue's 64 KiB for one command. */
const TOO_LARGE_CHARACTERS = 70_000;

test('refuses a command too large for the queue before it is stored', async () => {
    const server = await createPGliteTracedRallarServer();
    try {
        const session = await issueTracedTestSession(server.rallar.runtime, 'alice');

        const refused = await createGroup(server, session, { text: 'x'.repeat(TOO_LARGE_CHARACTERS) });

        assert.equal(refused.status, 400);
        assert.equal((await refused.json()).code, 'app-inbox-command-too-large');
        assert.equal(await countGroupCommands(server), 0);
        assert.equal((await createGroup(server, session, { text: 'x' })).status, 201);
        assert.equal(await countGroupCommands(server), 1);
    }
    finally {
        await server.stop();
    }
}, 30_000);

test('refuses an authentication command too large for the queue before it is stored', async () => {
    const server = await createPGliteTracedRallarServer();
    try {
        const session = await issueTracedTestSession(server.rallar.runtime, 'alice');

        const refused = await issueAgentTickets(server, session, 'x'.repeat(TOO_LARGE_CHARACTERS));

        assert.equal(refused.status, 400);
        assert.equal((await refused.json()).code, 'app-inbox-command-too-large');
        assert.equal(await countAgentTicketCommands(server), 0);
        assert.equal((await issueAgentTickets(server, session, 'agent-1')).status, 200);
        assert.equal(await countAgentTicketCommands(server), 1);
    }
    finally {
        await server.stop();
    }
}, 30_000);

async function createGroup({ app }: PGliteTracedRallarServer, session: AuthSession, metadata: Record<string, string>): Promise<Response> {
    return await app.request(`/api/state/apps/size/workspaces/main/groups/requests/${crypto.randomUUID()}`, {
        method: 'POST',
        headers: {
            authorization: `Bearer ${session.accessToken}`,
            'x-client-id': session.clientId,
            'content-type': 'application/json'
        },
        body: JSON.stringify({
            groupId: crypto.randomUUID(),
            displayName: 'Friday room',
            metadata,
            kind: 'room',
            joinMode: 'open',
            createdByPrincipalId: session.clientId,
            actorPrincipalId: session.clientId
        })
    });
}

async function countGroupCommands({ sql }: PGliteTracedRallarServer): Promise<number> {
    const [row] = await sql<{ count: number; }[]>`
        select count(*)::int as count from resource_inbox where ri_topic_id = 'GROUP_CREATE'
    `;
    return row.count;
}

async function issueAgentTickets({ app }: PGliteTracedRallarServer, session: AuthSession, agentId: string): Promise<Response> {
    return await app.request(`/api/auth/agent-session-tickets/requests/${crypto.randomUUID()}`, {
        method: 'POST',
        headers: {
            authorization: `Bearer ${session.accessToken}`,
            'x-client-id': session.clientId,
            'content-type': 'application/json'
        },
        body: JSON.stringify({ agentIds: [agentId] })
    });
}

async function countAgentTicketCommands({ sql }: PGliteTracedRallarServer): Promise<number> {
    const [row] = await sql<{ count: number; }[]>`
        select count(*)::int as count from resource_inbox where ri_topic_id = 'AUTH_AGENT_SESSION_TICKETS_ISSUE'
    `;
    return row.count;
}
