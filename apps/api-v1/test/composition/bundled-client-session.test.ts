import { afterEach, expect, test } from 'bun:test';

import { createHmacAuthCredentialIssuer } from '@shared-server/rallar-system/auth/credentials/auth-credential-issuer.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';

import { CONFIGURATION_SECRET_SENTINELS } from '../configuration/api-v1-configuration-test-fixture.ts';
import { preparePGliteTracedRallarServer, type PGliteTracedRallarServer } from '../db/pglite-traced-rallar-test-runtime.ts';

const BUNDLED_CLIENT_ID = 'admin';
/** The bundled client's user name under a client id of the account's own. */
const ACCOUNT_CLIENT_ID = 'user-7';

const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
    for (const stop of stops.splice(0)) {
        await stop();
    }
});

test('a session of a bundled client is refused while the static clients are disabled', async () => {
    const server = await startServer('disabled');
    const accessToken = await writeStoredSession(server, BUNDLED_CLIENT_ID);

    expect(await requestWithEveryCredential(server, BUNDLED_CLIENT_ID, accessToken)).toEqual({
        request: 401,
        webSocketTicketIssue: 401,
        agentTicketIssue: 401,
        // As for every ticket whose session is gone.
        agentTicketConsume: 404,
        webSocketUpgrade: 401
    });
});

test.each([
    { staticClientsMode: 'disabled', clientId: ACCOUNT_CLIENT_ID },
    { staticClientsMode: 'demo', clientId: BUNDLED_CLIENT_ID }
])('a session of $clientId is accepted while the static clients are $staticClientsMode', async ({ staticClientsMode, clientId }) => {
    const server = await startServer(staticClientsMode);
    const accessToken = await writeStoredSession(server, clientId);

    expect(await requestWithEveryCredential(server, clientId, accessToken)).toEqual({
        request: 200,
        webSocketTicketIssue: 200,
        agentTicketIssue: 200,
        agentTicketConsume: 200,
        // Past its ticket and its session, the upgrade ends at the listener that an in-process request lacks.
        webSocketUpgrade: 500
    });
});

async function startServer(staticClientsMode: string): Promise<PGliteTracedRallarServer> {
    const server = await preparePGliteTracedRallarServer({ authentication: { staticClientsMode } });
    server.rallar.mountWebSocket(server.app).mountRest(server.app).start();
    stops.push(server.stop);
    return server;
}

/** A session with its two kinds of ticket, written as rows, as a server with another configuration left them. */
async function writeStoredSession({ sql }: PGliteTracedRallarServer, clientId: string): Promise<string> {
    const stored = new AuthSessionRepository(new PSqlRuntimeStateRepository(sql));
    const issuedAtEpochMs = Date.now() - 1_000;
    const expiresAtEpochMs = issuedAtEpochMs + 60_000;
    const session = { clientId, sessionId: `${clientId}-session`, issuedAtEpochMs, expiresAtEpochMs };
    const accessToken = await createHmacAuthCredentialIssuer(CONFIGURATION_SECRET_SENTINELS.authenticationCredentialSecret)
        .issueAccessToken(session.sessionId);
    await stored.putSession({ ...session, username: BUNDLED_CLIENT_ID, accessToken });
    await stored.putWebSocketTicket({ ...session, ticket: `${clientId}-socket-ticket`, generationVersion: 1 });
    await stored.putAgentSessionTicket({ ...session, ticket: `${clientId}-agent-ticket`, agentId: 'agent-1' });
    return accessToken;
}

async function requestWithEveryCredential({ app }: PGliteTracedRallarServer, clientId: string, accessToken: string) {
    const account = { authorization: `Bearer ${accessToken}`, 'x-client-id': clientId };
    const post = async (path: string, body: object, headers: Record<string, string>) =>
        (await app.request(`/api/auth/${path}/requests/bundled-client-session-${clientId}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-request-id': 'trace-bundled-client-session', ...headers },
            body: JSON.stringify(body)
        })).status;
    return {
        request: (await app.request('/api/friends/apps/rallar-server/workspaces/default', { headers: account })).status,
        webSocketTicketIssue: await post('ws-ticket', {}, account),
        agentTicketIssue: await post('agent-session-tickets', { agentIds: ['agent-2'] }, account),
        agentTicketConsume: await post('agent-session-tickets/consume', { ticket: `${clientId}-agent-ticket` }, {}),
        webSocketUpgrade: (await app.request(`/api/ws/${clientId}-session?ticket=${clientId}-socket-ticket`, {
            headers: { upgrade: 'websocket' }
        })).status
    };
}
