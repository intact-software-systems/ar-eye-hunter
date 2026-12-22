import { describe, expect, it } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import type { ClientStateWritten } from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import { toAuthenticatedClientMutationContextId } from '@shared-server/rallar-system/client-state/inbox/authenticated-client-mutation-ingress.ts';
import type { ClientSession } from '@shared/api/client-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { Either } from '@shared/resilience/Either.ts';

import {
    delayEntry,
    dequeueNext,
    releaseEntry,
    waitForQueuedType
} from './test-support/app-inbox-queue-entry-test-helpers.ts';
import {
    createAppInboxWsCloseHarness as createHarness,
    createAuthorisedWsCloseFacts as closeFacts,
    type AppInboxWsCloseHarness
} from './test-support/app-inbox-ws-close-test-harness.ts';

const SCOPE: StateScope = { applicationId: 'ar-eye-hunter', workspaceId: 'default' };

// One browser session opens connection A and then connection B. A's ticket was issued by inbox row 11 and B's by the
// later row 12, so B is the newer connection whatever order the two connects are enqueued or committed in.
const A_TICKET_ROW = 11;
const B_TICKET_ROW = 12;

describe('connection generations of one session through the AppInbox', () => {
    it('LATE: keeps B current when A\'s connect commits after B\'s', async () => {
        const harness = await createHarness();
        const a = closeFacts(harness.authSession, 'generation-a', 0);
        const b = closeFacts(harness.authSession, 'generation-b', 10);
        const connectA = await harness.startAuthorisedWsConnect({ ...a, ticketGenerationVersion: A_TICKET_ROW });
        await delayEntry(harness.queue, connectA);
        await harness.startAuthorisedWsConnect({ ...b, ticketGenerationVersion: B_TICKET_ROW });
        await dequeueNext(harness.reader);

        await releaseEntry(harness.queue, connectA);
        await dequeueNext(harness.secondReader);

        expect((await harness.readAuthorisedWsConnectResult('generation-b')).right?.status).toBe('ok');
        expect((await harness.readAuthorisedWsConnectResult('generation-a')).right).toEqual({
            status: 'inactive',
            sessionId: harness.authSession.sessionId,
            generationId: 'generation-a'
        });
        expect(await readStoredSession(harness)).toMatchObject({
            generationId: 'generation-b',
            generationVersion: B_TICKET_ROW,
            status: 'active'
        });
    });

    it('FROZEN: keeps B current when A\'s connect is enqueued only after B committed', async () => {
        const harness = await createHarness();
        const a = closeFacts(harness.authSession, 'generation-a', 0);
        const b = closeFacts(harness.authSession, 'generation-b', 10);
        await harness.startAuthorisedWsConnect({ ...b, ticketGenerationVersion: B_TICKET_ROW });
        await dequeueNext(harness.reader);

        await harness.startAuthorisedWsConnect({ ...a, ticketGenerationVersion: A_TICKET_ROW });
        await dequeueNext(harness.secondReader);

        expect((await harness.readAuthorisedWsConnectResult('generation-a')).right?.status).toBe('inactive');
        expect(await readStoredSession(harness)).toMatchObject({
            generationId: 'generation-b',
            generationVersion: B_TICKET_ROW,
            status: 'active'
        });
    });

    it('consumes the superseded connect\'s ticket and records no holder for it', async () => {
        const harness = await createHarness();
        const a = closeFacts(harness.authSession, 'generation-a', 0);
        const b = closeFacts(harness.authSession, 'generation-b', 10);
        await harness.startAuthorisedWsConnect({ ...b, ticketGenerationVersion: B_TICKET_ROW });
        await dequeueNext(harness.reader);
        await harness.startAuthorisedWsConnect({ ...a, ticketGenerationVersion: A_TICKET_ROW });
        await dequeueNext(harness.reader);

        expect(await harness.runtimeRepository.findAllEntries('auth-sessions:ws-tickets')).toEqual([]);
        expect(
            await harness.clientState.connectionHolders.readGenerationRecord({
                sessionId: harness.authSession.sessionId,
                generationId: 'generation-a'
            })
        ).toBeNull();
    });
});

describe('a WebSocket ticket issued before tickets carried a generation version', () => {
    it('rejects its connect as an unknown ticket, in one attempt, and numbers nothing from it', async () => {
        const harness = await createHarness();
        const facts = closeFacts(harness.authSession, 'generation-pre-change', 0);
        await harness.startAuthorisedWsConnect(facts);
        const [storageKey, stored] = [...harness.runtimeRepository.data].find(([key]) => key.includes('ws-tickets'))!;
        const { generationVersion: _generationVersion, ...preChange } = JSON.parse(stored.value);
        harness.runtimeRepository.data.set(storageKey, { ...stored, value: JSON.stringify(preChange) });

        await dequeueNext(harness.reader);

        expect((await harness.readAuthorisedWsConnectResult('generation-pre-change')).right).toEqual({
            status: 'ticket-rejected',
            sessionId: harness.authSession.sessionId,
            generationId: 'generation-pre-change'
        });
        expect(await readStoredSession(harness)).toBeUndefined();
        const [connect] = await harness.queue.readEntries();
        expect(connect).toMatchObject({ status: 'COMPLETED', dequeueAudit: { attempts: 1 } });
    });
});

describe('an HTTP connect\'s generation version through the AppInbox', () => {
    it('creates the session with its own inbox row number', async () => {
        const harness = await createHarness();

        const written = await connectOverHttp(harness, 'http-generation');

        const [connect] = await harness.queue.readEntries();
        expect((await readStoredSession(harness))?.generationVersion).toBe(Number(connect!.db!.id));
        expect(written.right?.result.event?.eventType).toBe('session-connected');
    });

    it('cannot replace a generation numbered higher than its own row', async () => {
        const harness = await createHarness();
        const b = closeFacts(harness.authSession, 'generation-b', 10);
        await harness.startAuthorisedWsConnect({ ...b, ticketGenerationVersion: 1_000 });
        await dequeueNext(harness.reader);

        const written = await connectOverHttp(harness, 'http-generation');

        expect(written.right?.result.event).toBeNull();
        expect(await readStoredSession(harness)).toMatchObject({ generationId: 'generation-b', generationVersion: 1_000 });
    });

    it('replaces a generation numbered lower than its own row, with no start instant of its own', async () => {
        const harness = await createHarness();
        const olderHttp = await connectOverHttp(harness, 'http-generation-1');
        const olderVersion = (await readStoredSession(harness))!.generationVersion;

        const written = await connectOverHttp(harness, 'http-generation-2');

        expect(olderHttp.right?.result.event?.eventType).toBe('session-connected');
        expect(written.right?.result.event?.eventType).toBe('session-connected');
        const stored = await readStoredSession(harness);
        expect(stored).toMatchObject({ generationId: 'http-generation-2', status: 'active' });
        expect(stored!.generationVersion).toBeGreaterThan(olderVersion);
    });
});

async function readStoredSession(harness: AppInboxWsCloseHarness): Promise<ClientSession | undefined> {
    return await harness.clients.findSession({
        ...SCOPE,
        principalId: harness.authSession.clientId,
        clientInstanceId: harness.authSession.clientId,
        sessionId: harness.authSession.sessionId
    });
}

/** An HTTP connect of the harness session, naming no start instant: only its inbox row number orders it. */
async function connectOverHttp(
    harness: AppInboxWsCloseHarness,
    generationId: string
): Promise<Either<AppInboxFailure, ClientStateWritten>> {
    const principalId = harness.authSession.clientId;
    const sessionId = harness.authSession.sessionId;
    const requestId = `http-connect-${generationId}`;
    const pending = harness.client.writeAuthenticatedEntryUntilCompletion({
        traceId: 'trace-test-fixture',
        type: AppInboxType.CLIENT_SESSION_CONNECT,
        topicId: AppInboxType.CLIENT_SESSION_CONNECT,
        resourceId: requestId,
        contextId: toAuthenticatedClientMutationContextId({
            scope: SCOPE,
            principalId,
            callerClientId: principalId,
            callerSessionId: sessionId
        }),
        senderId: principalId,
        data: {
            scope: SCOPE,
            principalId,
            clientInstanceId: principalId,
            sessionId,
            request: {
                generationId,
                expiresAtEpochMs: Date.now() + 60_000,
                actorPrincipalId: principalId,
                actorSessionId: sessionId,
                requestId
            }
        }
    }, harness.authSession);
    await waitForQueuedType(harness.queue, AppInboxType.CLIENT_SESSION_CONNECT);
    await dequeueNext(harness.reader);
    return await pending;
}
