import { describe, expect, it } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { WS_AUTH_TICKETS_NAMESPACE } from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import type { ClientStateWritten } from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import { toAuthenticatedClientMutationContextId } from '@shared-server/rallar-system/client-state/inbox/authenticated-client-mutation-ingress.ts';
import type { RuntimeStateEntry } from '@shared-server/runtime-state/runtime-state-repository.ts';
import type { ClientEvent, ClientSession } from '@shared/api/client-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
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
// later row 12, so B is the newer connection whatever order the two connects are enqueued or committed in. The clocks
// disagree with the numbers: A's process says A started after B.
const A_TICKET_ROW = 11;
const B_TICKET_ROW = 12;
const A_START_OFFSET_MS = 10;
const B_START_OFFSET_MS = 0;

describe('connection generations of one session through the AppInbox', () => {
    it('LATE: keeps B current when A\'s connect commits after B\'s', async () => {
        const harness = await createHarness();
        const a = closeFacts(harness.authSession, 'generation-a', A_START_OFFSET_MS);
        const b = closeFacts(harness.authSession, 'generation-b', B_START_OFFSET_MS);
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
        const a = closeFacts(harness.authSession, 'generation-a', A_START_OFFSET_MS);
        const b = closeFacts(harness.authSession, 'generation-b', B_START_OFFSET_MS);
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

    it('writes nothing for a superseded connect but its ticket\'s consumption', async () => {
        const harness = await createHarness();
        const a = closeFacts(harness.authSession, 'generation-a', A_START_OFFSET_MS);
        const b = closeFacts(harness.authSession, 'generation-b', B_START_OFFSET_MS);
        await harness.startAuthorisedWsConnect({ ...b, ticketGenerationVersion: B_TICKET_ROW });
        await dequeueNext(harness.reader);
        const afterB = await readWrittenRows(harness);

        await harness.startAuthorisedWsConnect({ ...a, ticketGenerationVersion: A_TICKET_ROW });
        expect(await harness.runtimeRepository.findAllEntries(WS_AUTH_TICKETS_NAMESPACE)).toHaveLength(1);
        await dequeueNext(harness.reader);

        // Client rows, lifecycle guard, holder record, ticket, events and outbox: exactly what B's connect left.
        expect(await readWrittenRows(harness)).toEqual(afterB);
        expect(await harness.runtimeRepository.findAllEntries(WS_AUTH_TICKETS_NAMESPACE)).toEqual([]);
        expect(afterB.events).toHaveLength(1);
        expect(afterB.outbox.size).toBeGreaterThan(0);
    });
});

describe('a WebSocket ticket row without a generation version', () => {
    it('fails its connect in one attempt, as any malformed row does, and writes nothing', async () => {
        const harness = await createHarness();
        await harness.startAuthorisedWsConnect(closeFacts(harness.authSession, 'generation-unnumbered', 0));
        const [storageKey, stored] = [...harness.runtimeRepository.data].find(([key]) => key.includes(WS_AUTH_TICKETS_NAMESPACE))!;
        const { generationVersion: _generationVersion, ...unnumbered } = JSON.parse(stored.value);
        harness.runtimeRepository.data.set(storageKey, { ...stored, value: JSON.stringify(unnumbered) });
        const beforeConnect = new Map(harness.runtimeRepository.data);

        await dequeueNext(harness.reader);

        expect((await harness.readAuthorisedWsConnectResult('generation-unnumbered')).left).toMatchObject({
            code: 'app-inbox-malformed-command',
            status: 400
        });
        expect(harness.runtimeRepository.data).toEqual(beforeConnect);
        const [connect] = await harness.queue.readEntries();
        expect(connect).toMatchObject({ status: 'NON_RETRYABLE', dequeueAudit: { attempts: 1 } });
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
        const afterB = await readWrittenRows(harness);

        const written = await connectOverHttp(harness, 'http-generation');

        expect(written.right?.result.event).toBeNull();
        expect(await readWrittenRows(harness)).toEqual(afterB);
        expect(await readStoredSession(harness)).toMatchObject({ generationId: 'generation-b', generationVersion: 1_000 });
    });

    it('replaces a generation numbered lower than its own row, with no start instant of its own', async () => {
        const harness = await createHarness();
        const olderHttp = await connectOverHttp(harness, 'http-generation-1');

        const written = await connectOverHttp(harness, 'http-generation-2');

        expect(olderHttp.right?.result.event?.eventType).toBe('session-connected');
        expect(written.right?.result.event?.eventType).toBe('session-connected');
        expect(await readStoredSession(harness)).toMatchObject({
            generationId: 'http-generation-2',
            generationVersion: 2,
            status: 'active'
        });
    });
});

interface WrittenRows {
    readonly runtime: ReadonlyMap<string, RuntimeStateEntry>;
    readonly events: readonly ClientEvent[];
    readonly outbox: ReadonlyMap<string, ResourceEntry>;
}

/** Every row the harness's committed transactions stored outside the inbox itself. */
async function readWrittenRows(harness: AppInboxWsCloseHarness): Promise<WrittenRows> {
    return {
        runtime: new Map(harness.runtimeRepository.data),
        events: await harness.clientState.listEvents({ ...SCOPE, principalId: harness.authSession.clientId }),
        outbox: new Map(harness.outboxEntries)
    };
}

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
