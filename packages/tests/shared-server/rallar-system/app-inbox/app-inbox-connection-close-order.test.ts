import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { PresentedWsTicket } from '@shared-server/rallar-system/auth/ws-ticket/auth-ws-ticket-consumption.ts';
import { toAuthorisedWsClientConnection } from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import {
    CLIENT_STATE_SESSIONS_NAMESPACE,
    CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE
} from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { putAuthorisedWsTestTicket } from '../client-state/authorised-ws-test-ticket.ts';
import { TEST_WS_CONNECTION_HOLDER_ID } from '../client-state/connection-holder/test-support/test-ws-connection-holder.ts';
import { delayEntry, dequeueNext, releaseEntry, requireQueuedType, waitForQueuedType } from './test-support/app-inbox-queue-entry-test-helpers.ts';
import {
    createAppInboxWsCloseHarness as createHarness,
    toWsCloseHarnessTicket,
    type AppInboxWsCloseHarness,
    type AuthorisedWsCloseFacts
} from './test-support/app-inbox-ws-close-test-harness.ts';
import { enqueueClientClose, enqueueConnectAbandon, readHeldGenerations } from './test-support/app-inbox-ws-close-test-steps.ts';

const SCOPE = { applicationId: 'ar-eye-hunter', workspaceId: 'default' } as const;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const DEAD_TICKET_NUMBER = 11;

afterEach(() => {
    vi.restoreAllMocks();
});

// The browser connects to process A, its socket ends, and it reconnects later to process B. Each start and id comes from
// the process that minted it, so B's can sort before A's: only the tickets' numbers say which connection is newer.
describe.each([
    {
        clocks: 'process B\'s clock behind A\'s',
        older: { generationId: 'aaaa-on-a', ticket: 11, clockOffsetMs: 5_000 },
        newer: { generationId: 'bbbb-on-b', ticket: 12, clockOffsetMs: -5_000 }
    },
    {
        clocks: 'equal starts, the newer id sorting first',
        older: { generationId: 'f000-on-a', ticket: 11, clockOffsetMs: 0 },
        newer: { generationId: '0000-on-b', ticket: 12, clockOffsetMs: 0 }
    }
])('one session\'s connections across processes: $clocks', ({ older: olderInput, newer: newerInput }) => {
    it('opens the newer connection after the older one closed', async () => {
        const { harness, older, newer } = await openPair(olderInput, newerInput);
        await connect(harness, older);
        await close(harness, older);

        expect(await connect(harness, newer)).toBe('ok');

        expect(await readActiveGenerations(harness)).toEqual([newer.generationId]);
    });

    it('gives the session to the newer connection when it connects while the older is open', async () => {
        const { harness, older, newer } = await openPair(olderInput, newerInput);
        await connect(harness, older);

        expect(await connect(harness, newer)).toBe('ok');

        expect(await readActiveGenerations(harness)).toEqual([newer.generationId]);
    });

    it('keeps the newer connection open through the older one\'s late close', async () => {
        const { harness, older, newer } = await openPair(olderInput, newerInput);
        await connect(harness, older);
        await connect(harness, newer);

        await close(harness, older);

        expect(await readActiveGenerations(harness)).toEqual([newer.generationId]);
        expect(await readHeldGenerations(harness)).toEqual([newer.generationId]);
    });

    it('refuses the older connection that connects after the newer', async () => {
        const { harness, older, newer } = await openPair(olderInput, newerInput);
        await connect(harness, newer);

        expect(await connect(harness, older)).toBe('inactive');

        expect(await readActiveGenerations(harness)).toEqual([newer.generationId]);
    });

    it('FROZEN: refuses the older connection that connects after the newer one closed', async () => {
        const { harness, older, newer } = await openPair(olderInput, newerInput);
        await connect(harness, newer);
        await close(harness, newer);

        expect(await connect(harness, older)).toBe('inactive');

        expect(await readActiveGenerations(harness)).toEqual([]);
    });
});

describe('a connect processed after its connection ended', () => {
    it('LATE: opens nothing after its own abandon', async () => {
        const harness = await createHarness();
        const dead = connectionOf(harness, { generationId: 'dead', ticket: 11, clockOffsetMs: 0 });
        const entry = await harness.startAuthorisedWsConnect(dead);
        await delayEntry(harness.queue, entry);
        await enqueueConnectAbandon(harness, dead);
        await dequeueNext(harness.secondReader);

        await releaseEntry(harness.queue, entry);
        await dequeueNext(harness.reader);

        expect((await harness.readAuthorisedWsConnectResult(dead.generationId)).right?.status).toBe('ticket-rejected');
        expect(await readActiveGenerations(harness)).toEqual([]);
        expect(await readHeldGenerations(harness)).toEqual([]);
    });

    it('opens nothing when it is delivered again after its socket closed', async () => {
        const harness = await createHarness();
        const closed = connectionOf(harness, { generationId: 'closed', ticket: 11, clockOffsetMs: 0 });
        await connect(harness, closed);
        await close(harness, closed);
        const warnings: Parameters<typeof console.warn>[] = [];
        vi.spyOn(console, 'warn').mockImplementation((...logged) => void warnings.push(logged));

        await releaseEntry(harness.queue, await requireQueuedType(harness.queue, AppInboxType.CLIENT_AUTHORISED_WS_CONNECT));
        await dequeueNext(harness.reader);

        expect(warnings).toEqual([[
            'Authorised WebSocket connect rejected its ticket',
            expect.objectContaining({ generationId: closed.generationId, issues: ['ticket-missing'] })
        ]]);
        expect(await readActiveGenerations(harness)).toEqual([]);
        expect(await readHeldGenerations(harness)).toEqual([]);
    });

    it('FROZEN: opens nothing once the newer, closed session\'s row is swept, because its ticket expired long before', async () => {
        const harness = await createHarness({ authSessionExpiresAtEpochMs: Date.now() + 30 * DAY_MS });
        const older = connectionOf(harness, { generationId: 'frozen', ticket: 11, clockOffsetMs: 0 });
        const newer = connectionOf(harness, { generationId: 'closed', ticket: 12, clockOffsetMs: 0 });
        const entry = await harness.startAuthorisedWsConnect(older);
        await delayEntry(harness.queue, entry);
        await connect(harness, newer);
        await close(harness, newer);
        advanceClock(harness, 8 * DAY_MS);
        await harness.runtimeRepository.deleteExpired(CLIENT_STATE_SESSIONS_NAMESPACE);
        expect(await harness.runtimeRepository.findAllEntries(CLIENT_STATE_SESSIONS_NAMESPACE)).toEqual([]);

        await releaseEntry(harness.queue, entry);
        await dequeueNext(harness.reader);

        expect((await harness.readAuthorisedWsConnectResult(older.generationId)).right?.status).toBe('ticket-rejected');
        expect(await readActiveGenerations(harness)).toEqual([]);
    });
});

// A ticket is derived from its request id and session, so the same request id issues the same ticket again once its
// finished row expired. Queued rows have no expiry, so a connect can wait past that.
describe('a ticket issued again under its own request id after an hour', () => {
    it('does not admit the abandoned connect that presented the ticket it replaces', async () => {
        const { harness, dead, entry } = await openWaitingConnect();
        await enqueueConnectAbandon(harness, dead);
        await dequeueNext(harness.secondReader);
        advanceClock(harness, 2 * HOUR_MS);
        const issuedAgain = await issueDeadTicketAgain(harness, DEAD_TICKET_NUMBER);

        await releaseEntry(harness.queue, entry);
        await dequeueNext(harness.reader);

        expect((await harness.readAuthorisedWsConnectResult(dead.generationId)).right?.status).toBe('ticket-rejected');
        expect(await readActiveGenerations(harness)).toEqual([]);
        expect(await connectWithTicket(harness, issuedAgain)).toBe('ok');
        expect(await readActiveGenerations(harness)).toEqual(['next']);
    });

    it('is not spent by the abandon of the connect that presented the ticket it replaces', async () => {
        const { harness, dead, entry } = await openWaitingConnect();
        advanceClock(harness, 2 * HOUR_MS);
        const issuedAgain = await issueDeadTicketAgain(harness, DEAD_TICKET_NUMBER);

        await enqueueConnectAbandon(harness, dead);
        await dequeueNext(harness.secondReader);

        expect(await connectWithTicket(harness, issuedAgain)).toBe('ok');
        await releaseEntry(harness.queue, entry);
        await dequeueNext(harness.reader);
        expect(await readActiveGenerations(harness)).toEqual(['next']);
    });

    it('leaves the late abandon to close the generation whose connect did commit', async () => {
        const { harness, dead, entry } = await openWaitingConnect();
        await releaseEntry(harness.queue, entry);
        await dequeueNext(harness.reader);
        expect(await readActiveGenerations(harness)).toEqual([dead.generationId]);
        advanceClock(harness, 2 * HOUR_MS);
        const issuedAgain = await issueDeadTicketAgain(harness, DEAD_TICKET_NUMBER + 1);

        await enqueueConnectAbandon(harness, dead);
        await dequeueNext(harness.secondReader);

        expect(await readActiveGenerations(harness)).toEqual([]);
        expect(await readHeldGenerations(harness)).toEqual([]);
        expect(await connectWithTicket(harness, issuedAgain)).toBe('ok');
    });
});

// The API deploys by stopping every process, then starting the new build, while an auth session outlives it.
describe('rows an earlier build stored', () => {
    it('opens a returning session past the client close guard the earlier build kept, whatever start it names', async () => {
        const harness = await createHarness();
        const principalId = harness.authSession.clientId;
        const sessionId = harness.authSession.sessionId;
        const returning = connectionOf(harness, { generationId: 'returning', ticket: 13, clockOffsetMs: 0 });
        const expireAtEpochMs = Date.now() + 60_000;
        await harness.runtimeRepository.upsert({
            namespace: 'ws-session-close-high-water',
            key: ['client', SCOPE.applicationId, SCOPE.workspaceId, principalId, principalId, sessionId].join(':'),
            value: JSON.stringify({
                version: 3,
                status: 'closed',
                scope: { kind: 'client', ...SCOPE, principalId, clientInstanceId: principalId },
                sessionId,
                generationId: 'generation-before-deploy',
                generationStartedAtEpochMs: returning.input.connectedAtEpochMs + 5_000,
                disconnectedAtEpochMs: returning.input.connectedAtEpochMs + 6_000,
                reason: 'server-shutdown',
                expireAtEpochMs
            }),
            expireAtTimestamp: expireAtEpochMs
        });

        expect(await connect(harness, returning)).toBe('ok');

        expect(await readActiveGenerations(harness)).toEqual([returning.generationId]);
    });

    it('finds the holder record the earlier build stored, so a survivor closes its connection', async () => {
        const harness = await createHarness();
        const holderId = 'process-before-deploy';
        const facts = connectionOf(harness, { generationId: 'before-deploy', ticket: 11, clockOffsetMs: 0 });
        const expireAtEpochMs = Date.now() + 60_000;
        await harness.runtimeRepository.upsert({
            namespace: CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE,
            key: `holder=${holderId}:session=${facts.authSession.sessionId}:generation=${facts.generationId}`,
            value: JSON.stringify({ version: 1, holderId, connection: toAuthorisedWsClientConnection(facts), expireAtEpochMs }),
            expireAtTimestamp: expireAtEpochMs
        });

        expect(await harness.clientState.connectionHolders.readNextHolderId(null)).toBe(holderId);
        expect(await readHeldGenerations(harness, holderId)).toEqual([facts.generationId]);
    });
});

interface WaitingConnect {
    readonly harness: AppInboxWsCloseHarness;
    readonly dead: AuthorisedWsCloseFacts;
    readonly entry: ResourceEntry;
}

/** The connect of a login that outlives the retention window, queued but not yet run. */
async function openWaitingConnect(): Promise<WaitingConnect> {
    const harness = await createHarness({ authSessionExpiresAtEpochMs: Date.now() + 30 * DAY_MS });
    const facts = connectionOf(harness, { generationId: 'dead', ticket: DEAD_TICKET_NUMBER, clockOffsetMs: 0 });
    const dead = { ...facts, input: { ...facts.input, expiresAtEpochMs: harness.authSession.expiresAtEpochMs } };
    const entry = await harness.startAuthorisedWsConnect(dead);
    await delayEntry(harness.queue, entry);
    return { harness, dead, entry };
}

/** A ticket issued again keeps the number of its first issue, or takes a greater one once the sweep removed its request's row. */
async function issueDeadTicketAgain(harness: AppInboxWsCloseHarness, generationVersion: number): Promise<PresentedWsTicket> {
    return await putAuthorisedWsTestTicket(new AuthSessionRepository(harness.runtimeRepository), {
        session: harness.authSession,
        ticket: toWsCloseHarnessTicket('dead'),
        generationVersion
    });
}

/** The client's next upgrade, presenting the ticket its repeated request was answered with. */
async function connectWithTicket(
    harness: AppInboxWsCloseHarness,
    presentedTicket: PresentedWsTicket
): Promise<string | undefined> {
    const pending = harness.client.writeAuthorisedWsClientConnect({
        authSession: harness.authSession,
        generationId: 'next',
        ...presentedTicket,
        holderId: TEST_WS_CONNECTION_HOLDER_ID,
        traceId: 'trace-ticket-issued-again',
        input: { ...SCOPE, connectedAtEpochMs: Date.now(), expiresAtEpochMs: harness.authSession.expiresAtEpochMs }
    });
    await waitForQueuedType(harness.queue, AppInboxType.CLIENT_AUTHORISED_WS_CONNECT);
    await dequeueNext(harness.reader);
    return (await pending).right?.status;
}

interface ConnectionOfInput {
    readonly generationId: string;
    readonly ticket: number;
    /** How far the clock of the process that holds the connection is from the test's. */
    readonly clockOffsetMs: number;
}

interface ConnectionPair {
    readonly harness: AppInboxWsCloseHarness;
    readonly older: AuthorisedWsCloseFacts;
    readonly newer: AuthorisedWsCloseFacts;
}

async function openPair(older: ConnectionOfInput, newer: ConnectionOfInput): Promise<ConnectionPair> {
    const harness = await createHarness();
    return { harness, older: connectionOf(harness, older), newer: connectionOf(harness, newer) };
}

function connectionOf(harness: AppInboxWsCloseHarness, { generationId, ticket, clockOffsetMs }: ConnectionOfInput): AuthorisedWsCloseFacts {
    const connectedAtEpochMs = harness.authSession.issuedAtEpochMs + 10_000 + clockOffsetMs;
    return {
        authSession: harness.authSession,
        generationId,
        ticketGenerationVersion: ticket,
        input: { ...SCOPE, connectedAtEpochMs, expiresAtEpochMs: connectedAtEpochMs + 60_000 },
        disconnectedAtEpochMs: connectedAtEpochMs + 1,
        reason: 'socket-closed'
    };
}

async function connect(harness: AppInboxWsCloseHarness, connection: AuthorisedWsCloseFacts): Promise<string | undefined> {
    await harness.startAuthorisedWsConnect(connection);
    await dequeueNext(harness.reader);
    return (await harness.readAuthorisedWsConnectResult(connection.generationId)).right?.status;
}

async function close(harness: AppInboxWsCloseHarness, connection: AuthorisedWsCloseFacts): Promise<void> {
    await enqueueClientClose(harness.client, connection);
    await dequeueNext(harness.secondReader);
}

/** Moves both the process clock and the clock that decides whether a stored row has expired. */
function advanceClock(harness: AppInboxWsCloseHarness, byMs: number): void {
    const realNow = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + byMs);
    harness.runtimeRepository.nowEpochMs = () => Date.now();
}

async function readActiveGenerations(harness: AppInboxWsCloseHarness): Promise<readonly string[]> {
    const snapshot = await harness.clients.readSnapshot({ ...SCOPE, principalId: harness.authSession.clientId });
    return snapshot?.activeSessions.map((session) => session.generationId) ?? [];
}
