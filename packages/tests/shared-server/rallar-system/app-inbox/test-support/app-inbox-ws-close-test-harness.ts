import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type { PresentedWsTicket } from '@shared-server/rallar-system/auth/ws-ticket/auth-ws-ticket-consumption.ts';
import type { ClientStateService } from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import { createClientStateService } from '@shared-server/rallar-system/client-state/client-state-service.ts';
import { AppClientInboxService } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-service.ts';
import type { ToAuthorisedWsClientConnectionInput } from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import type { AuthorisedWsClientMutationResult } from '@shared-server/rallar-system/client-state/inbox/client-state-inbox-result-codec.ts';
import type { ClientAuthorisedWsConnectReadInput } from '@shared-server/rallar-system/client-state/mutation/client-mutation-contracts.ts';
import { ClientStateRepository } from '@shared-server/rallar-system/client-state/persistence/client-state-repository.ts';
import type { GroupStateService } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import { createGroupStateService } from '@shared-server/rallar-system/group-state/group-state-service.ts';
import { GroupStateInboxService } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-service.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { createTestClientStateRepository, createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { FakeRuntimeStateRepository } from '../../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { putAuthorisedWsTestTicket } from '../../client-state/authorised-ws-test-ticket.ts';
import { TEST_WS_OUTBOUND_ADMISSION_NAMESPACE } from '../../client-state/client-state-test-runtime.ts';
import { LIVE_WS_CONNECTION_HOLDER_LEASES, TEST_WS_CONNECTION_HOLDER_ID } from '../../client-state/connection-holder/test-support/test-ws-connection-holder.ts';
import { TEST_DISCONNECTED_SESSION_RETENTION_MS } from '../../client-state/test-disconnected-session-retention.ts';
import { TestResourceInbox, TestResourceInboxResults } from './app-inbox-resource-fixtures.ts';
import { createAppInboxTestDatabase, type AppInboxTestDatabase } from './app-inbox-test-database.ts';
import { createTestInboxRowNumbers } from './create-test-inbox-row-numbers.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from './test-app-inbox-finished-retention.ts';

// Anchor the seed clock to the real processing clock. The AppInbox stamps and
// captures messages at Date.now(), so a fixed far-future base would make seeded
// connect/heartbeat timestamps read as future-dated relative to processing.
const NOW_EPOCH_MS = Date.now();
const SCOPE: StateScope = { applicationId: 'ar-eye-hunter', workspaceId: 'default' };
const SERVICE_ID = 'server-12345678';
const SECOND_SERVICE_ID = 'server-87654321';

interface AuthorisedWsConnectFacts extends StateScope {
    readonly connectedAtEpochMs: number;
    readonly expiresAtEpochMs: number;
}
export interface AppInboxWsCloseHarness {
    readonly queue: TestResourceInbox;
    readonly reader: InboxQueueReader;
    readonly secondReader: InboxQueueReader;
    readonly authSession: IssuedAuthSession;
    readonly client: AppClientInboxService;
    readonly group: GroupStateInboxService;
    /** A second process's inbox services, on the second reader under their own service id, as a survivor enqueues. */
    readonly secondClient: AppClientInboxService;
    readonly secondGroup: GroupStateInboxService;
    readonly clientState: ClientStateService;
    readonly groupState: GroupStateService;
    readonly clients: ClientStateRepository;
    readonly groups: GroupStateRepository;
    /** The runtime rows every service of the harness reads and writes. */
    readonly runtimeRepository: FakeRuntimeStateRepository;
    /** The outbox rows the committed AppInbox transactions stored, by key. */
    readonly outboxEntries: ReadonlyMap<string, ResourceEntry>;
    /** Deletes the harness auth session, as a logout or an auth expiry does while its socket is still open. */
    revokeAuthSession(): Promise<void>;
    /** Starts an upgrade's connect with a fresh ticket; it waits for its result while the test drives the queue. */
    startAuthorisedWsConnect(input: StartAuthorisedWsConnectInput): Promise<ResourceEntry>;
    /** The ticket a started connect presented, as its upgrade route read it. */
    presentedTicketOf(generationId: string): PresentedWsTicket;
    /** What the upgrade route is answered for a started connect, once the test has driven the queue past it. */
    readAuthorisedWsConnectResult(generationId: string): Promise<Either<AppInboxFailure, AuthorisedWsClientMutationResult>>;
}
export interface StartAuthorisedWsConnectInput extends ToAuthorisedWsClientConnectionInput {
    /** The process holding the socket; absent when the test is not about which process holds it. */
    readonly holderId?: string;
    /**
     * The inbox row number of the ticket's issue, for a test that orders connections itself; absent when the harness
     * issues the ticket as the connect starts, after every ticket it issued before.
     */
    readonly ticketGenerationVersion?: number;
}
interface AppInboxWsCloseHarnessOptions {
    readonly onRollback?: () => void;
    readonly onConditionalWrite?: FakeRuntimeStateRepository['beforeConditionalWrite'];
    /** When the harness login expires; a minute after the seed clock when the test is not about its expiry. */
    readonly authSessionExpiresAtEpochMs?: number;
}
interface PausedLifecycleRead {
    readonly reached: Promise<void>;
    resume(): void;
}

export interface AuthorisedWsCloseFacts {
    readonly authSession: IssuedAuthSession;
    readonly generationId: string;
    readonly input: AuthorisedWsConnectFacts;
    readonly disconnectedAtEpochMs: number;
    readonly reason: string;
    /** As for a started connect: only a test that orders connections itself names the ticket's number. */
    readonly ticketGenerationVersion?: number;
}

export function createAuthorisedWsCloseFacts(
    authSession: IssuedAuthSession,
    generationId: string,
    offset: number
): AuthorisedWsCloseFacts {
    const connectedAtEpochMs = NOW_EPOCH_MS - 1_000 + offset;
    return {
        authSession,
        generationId,
        input: {
            ...SCOPE,
            connectedAtEpochMs,
            expiresAtEpochMs: connectedAtEpochMs + 60_000
        },
        disconnectedAtEpochMs: connectedAtEpochMs + 1,
        reason: 'socket-closed'
    };
}

export async function createAppInboxWsCloseHarness(
    options: AppInboxWsCloseHarnessOptions = {}
): Promise<AppInboxWsCloseHarness> {
    const queue = new TestResourceInbox();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const secondReader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const results = new TestResourceInboxResults();
    const runtimeRepository = new FakeRuntimeStateRepository();
    runtimeRepository.beforeConditionalWrite = options.onConditionalWrite;
    const database = createAppInboxTestDatabase(queue, results, {
        runtimeRepository,
        onTransactionRollback: options.onRollback
    });
    const authSessions = new AuthSessionRepository(runtimeRepository);
    const authSession = issuedSession('owner', 'owner-session', options.authSessionExpiresAtEpochMs ?? NOW_EPOCH_MS + 60_000);
    await authSessions.putSession(authSession);
    const groupState = createGroupStateService({
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        runtimeRepository,
        groupStateEventStore: database.groupEventStore,
        serviceId: SERVICE_ID,
        readPlannedLayoutRow: async () => null,
        readAcceptedLayoutRow: async () => null,
        now: () => NOW_EPOCH_MS
    });
    const clientState = createClientStateService({
        runtimeRepository,
        clientStateEventStore: database.clientEventStore,
        serviceId: SERVICE_ID
    });
    const dependencies = { queue, results, database, clientState, groupState, authSessions };
    const { client, group } = installWsCloseReader(reader, dependencies, SERVICE_ID);
    const second = installWsCloseReader(secondReader, dependencies, SECOND_SERVICE_ID);
    const ticketRows = createTestInboxRowNumbers();
    const presentedTickets = new Map<string, PresentedWsTicket>();
    const connectResults = new Map<string, Promise<Either<AppInboxFailure, AuthorisedWsClientMutationResult>>>();
    return {
        queue,
        reader,
        secondReader,
        authSession,
        client,
        group,
        secondClient: second.client,
        secondGroup: second.group,
        clientState,
        groupState,
        clients: createTestClientStateRepository(runtimeRepository),
        groups: createTestGroupStateRepository(runtimeRepository, database.groupEventStore),
        runtimeRepository,
        outboxEntries: database.outboxEntries,
        revokeAuthSession: async () => await authSessions.deleteSession(authSession),
        startAuthorisedWsConnect: async (input) => {
            const presentedTicket = await putAuthorisedWsTestTicket(authSessions, {
                session: input.authSession,
                ticket: toWsCloseHarnessTicket(input.generationId),
                generationVersion: input.ticketGenerationVersion ?? ticketRows.issueTicketGenerationVersion()
            });
            presentedTickets.set(input.generationId, presentedTicket);
            const queuedKeys = new Set((await queue.readEntries()).map((entry) => JSON.stringify(entry.key)));
            connectResults.set(
                input.generationId,
                client.writeAuthorisedWsClientConnect({
                    authSession: input.authSession,
                    generationId: input.generationId,
                    input: input.input,
                    ...presentedTicket,
                    holderId: input.holderId ?? TEST_WS_CONNECTION_HOLDER_ID,
                    traceId: 'trace-app-inbox-ws-close-harness'
                })
            );
            return await waitForNewQueuedEntry(queue, queuedKeys);
        },
        presentedTicketOf: (generationId) => {
            const presentedTicket = presentedTickets.get(generationId);
            if (presentedTicket === undefined) {
                throw new Error(`No authorised connect was started for ${generationId}`);
            }
            return presentedTicket;
        },
        readAuthorisedWsConnectResult: async (generationId) => {
            const result = connectResults.get(generationId);
            if (result === undefined) {
                throw new Error(`No authorised connect was started for ${generationId}`);
            }
            return await result;
        }
    };
}

/** The ticket the harness issues for the connect of a generation. */
export function toWsCloseHarnessTicket(generationId: string): string {
    return `${generationId}-ticket`;
}

async function waitForNewQueuedEntry(queue: TestResourceInbox, queuedKeys: ReadonlySet<string>): Promise<ResourceEntry> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
        const entry = (await queue.readEntries()).find((candidate) => !queuedKeys.has(JSON.stringify(candidate.key)));
        if (entry !== undefined) {
            return entry;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('The authorised connect was not queued');
}

interface WsCloseReaderDependencies {
    readonly queue: TestResourceInbox;
    readonly results: TestResourceInboxResults;
    readonly database: AppInboxTestDatabase;
    readonly clientState: ClientStateService;
    readonly groupState: GroupStateService;
    readonly authSessions: AuthSessionRepository;
}

interface WsCloseReaderServices {
    readonly client: AppClientInboxService;
    readonly group: GroupStateInboxService;
}

function installWsCloseReader(
    reader: InboxQueueReader,
    dependencies: WsCloseReaderDependencies,
    serviceId: string
): WsCloseReaderServices {
    const shared = {
        inboxQueueReader: reader,
        resourceInboxRepository: dependencies.queue,
        resourceInboxResultsRepository: dependencies.results,
        database: dependencies.database
    };
    return {
        client: new AppClientInboxService(
            { ...shared, clientStateService: dependencies.clientState, holderLeases: LIVE_WS_CONNECTION_HOLDER_LEASES },
            {
                finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                serviceId,
                wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
                disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS
            }
        ),
        group: new GroupStateInboxService(
            {
                ...shared,
                groupStateService: dependencies.groupState,
                resultReader: {
                    readEvent: (ref, eventId) => dependencies.database.groupEventStore.readGroupEvent(ref, eventId)
                }
            },
            { finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS, serviceId }
        )
    };
}

export function pauseNextLifecycleRead(
    state: Pick<GroupStateService, 'sessionGenerationLifecycle'>
): PausedLifecycleRead {
    const lifecycle = state.sessionGenerationLifecycle;
    const paused = pauseOnce();
    const originalRead = lifecycle.read.bind(lifecycle);
    lifecycle.read = async (identity) => await paused.after(await originalRead(identity));
    return paused;
}

/** Holds the next authorised connect after its one point read observed the ticket and the client rows. */
export function pauseNextAuthorisedWsConnectRead(
    state: Pick<ClientStateService, 'readAuthorisedWsConnect'>
): PausedLifecycleRead {
    const paused = pauseOnce();
    const originalRead = state.readAuthorisedWsConnect.bind(state);
    Object.assign(state, {
        readAuthorisedWsConnect: async (input: ClientAuthorisedWsConnectReadInput) => await paused.after(await originalRead(input))
    });
    return paused;
}

function pauseOnce(): PausedLifecycleRead & Readonly<{ after<T>(read: T): Promise<T>; }> {
    const reached = Promise.withResolvers<void>();
    const resumed = Promise.withResolvers<void>();
    let pause = true;
    return {
        reached: reached.promise,
        resume: resumed.resolve,
        after: async (read) => {
            if (pause) {
                pause = false;
                reached.resolve();
                await resumed.promise;
            }
            return read;
        }
    };
}

function issuedSession(clientId: string, sessionId: string, expiresAtEpochMs: number): IssuedAuthSession {
    return {
        clientId,
        sessionId,
        accessToken: `${clientId}-token`,
        username: clientId,
        issuedAtEpochMs: NOW_EPOCH_MS - 1_000,
        expiresAtEpochMs
    };
}
