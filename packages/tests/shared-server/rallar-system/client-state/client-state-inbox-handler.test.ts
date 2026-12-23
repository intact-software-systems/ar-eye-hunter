import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it
} from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import {
    AppInboxType,
    type AppInboxEnqueue,
    type AppInboxMessageContext
} from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { encodeAppInboxResult } from '@shared-server/rallar-system/app-inbox/app-inbox-registration-codecs.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { authTicketDigestKey, WS_AUTH_TICKETS_NAMESPACE } from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import type { PersistedAuthSession } from '@shared-server/rallar-system/auth/persistence/persisted-auth-session.ts';
import type { PersistedWebSocketTicket } from '@shared-server/rallar-system/auth/persistence/persisted-auth-ticket.ts';
import type { AuthWsTicketConsumptionRead, PresentedWsTicket } from '@shared-server/rallar-system/auth/ws-ticket/auth-ws-ticket-consumption.ts';
import {
    CLIENT_EXPIRED_SESSION_PAGE_SIZE,
    type ClientExpiredSessionPageInput,
    type ClientStateWritten
} from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import type { WsConnectionHolderLease } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-lease.ts';
import {
    decodeWsConnectionHolderRecordEntry,
    type WsConnectionHolderRecordEntry
} from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record.ts';
import type {
    ClientAuthorisedWsConnectAbandonAppInboxPayload,
    ClientAuthorisedWsSessionDisconnectAppInboxPayload
} from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import {
    toAuthorisedWsClientConnectAbandonEnqueue,
    toAuthorisedWsClientConnectEnqueue,
    toAuthorisedWsClientConnection,
    toAuthorisedWsClientDisconnectEnqueue
} from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import {
    assertAuthorisedWsConnectOperation,
    assertClientMutationOperation,
    computeAuthorisedWsConnectOperation,
    computeClientMutationOperation,
    type AuthorisedWsConnectOperationComputed
} from '@shared-server/rallar-system/client-state/inbox/client-state-inbox-computation.ts';
import {
    ClientStateInboxHandler
} from '@shared-server/rallar-system/client-state/inbox/client-state-inbox-handler.ts';
import type { AuthorisedWsClientMutationResult } from '@shared-server/rallar-system/client-state/inbox/client-state-inbox-result-codec.ts';
import {
    toClientMutationIssuedSessionAuthority,
    toClientMutationSystemAuthority
} from '@shared-server/rallar-system/client-state/mutation/client-mutation-authority.ts';
import type {
    ClientMutationCommand,
    ClientMutationComputedWrite,
    ClientMutationRead
} from '@shared-server/rallar-system/client-state/mutation/client-mutation-contracts.ts';
import { toUpsertClientPrincipalMutationInput } from '@shared-server/rallar-system/client-state/mutation/command-input/to-upsert-client-principal-mutation-input.ts';
import { computeClientMutation } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-mutation.ts';
import { ClientStateRepositoryInvariantCorruptionError } from '@shared-server/rallar-system/client-state/persistence/client-state-persistence-contracts.ts';
import { CLIENT_STATE_SESSIONS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import type { ClientSessionExpiryCandidate } from '@shared-server/rallar-system/presence/session-expiry.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import type { RuntimeStateEntryValue } from '@shared-server/runtime-state/runtime-state-json-store.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import type {
    AuditStamp,
    ClientInstance,
    ClientPrincipal,
    ClientSession,
    ClientSnapshot
} from '@shared/api/client-types.ts';
import { toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import { Reservator } from '@shared/queuebox/dequeue/dequeue-controller.ts';
import { computeResourceInboxAttempt } from '@shared/queuebox/resource-inbox/resource-inbox-attempt-telemetry.ts';
import {
    EntityStatus,
    NEVER_EXPIRE_TS,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';
import { resourceInboxRetryExpiryAtEpochMs } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';

import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { TestResourceInbox, TestResourceInboxResults } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createAppInboxTestDatabase } from '../app-inbox/test-support/app-inbox-test-database.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { readClientExpiryTestEnqueueData } from './app-client-inbox-expiry-fixtures.ts';
import {
    authorisedConnectOperationInput,
    connectCommand,
    disconnectCommand,
    emptyRead,
    readAfterWrite,
    requireWrite
} from './client-mutation-compute-test-fixtures.ts';
import { TEST_WS_OUTBOUND_ADMISSION_NAMESPACE } from './client-state-test-runtime.ts';
import {
    TEST_WS_CONNECTION_HOLDER_ID,
    toTestWsConnectionHolderLease
} from './connection-holder/test-support/test-ws-connection-holder.ts';
import { TEST_DISCONNECTED_SESSION_RETENTION_MS } from './test-disconnected-session-retention.ts';

const NOW_EPOCH_MS = 1_000;
const SERVICE_ID = 'client-inbox-phase-test';
const SCOPE = { applicationId: 'app-1', workspaceId: 'workspace-1' } as const;
const SESSION: IssuedAuthSession = {
    clientId: 'alice',
    username: 'alice',
    sessionId: 'alice-session',
    accessToken: 'secret',
    issuedAtEpochMs: 500,
    expiresAtEpochMs: 10_000
};
const CONNECTION = toAuthorisedWsClientConnection({
    authSession: SESSION,
    generationId: 'generation-1',
    input: {
        ...SCOPE,
        clientInstanceId: 'browser',
        connectedAtEpochMs: 600,
        expiresAtEpochMs: 9_000
    }
});
const TICKET_DIGEST = 'alice-ticket-digest';
const PRESENTED_TICKET: PresentedWsTicket = { ticketDigest: TICKET_DIGEST, ticketIssuedAtEpochMs: SESSION.issuedAtEpochMs };
const TICKET_GENERATION_VERSION = 41;
const ABANDON: ClientAuthorisedWsConnectAbandonAppInboxPayload = {
    connection: CONNECTION,
    ...PRESENTED_TICKET,
    disconnectedAtEpochMs: 800,
    reason: 'websocket-connect-failed'
};
const FAR_FUTURE_EPOCH_MS = Date.parse('9999-12-31T23:59:59.999Z');
const STORED_TICKET: PersistedWebSocketTicket = {
    ticketDigest: TICKET_DIGEST,
    accessTokenDigest: 'alice-access-digest',
    sessionId: SESSION.sessionId,
    clientId: SESSION.clientId,
    issuedAtEpochMs: PRESENTED_TICKET.ticketIssuedAtEpochMs,
    expiresAtEpochMs: FAR_FUTURE_EPOCH_MS,
    generationVersion: TICKET_GENERATION_VERSION
};
const CURRENT_AUDIT: AuditStamp = {
    atEpochMs: 500,
    actor: { kind: 'service', serviceId: SERVICE_ID },
    reason: null,
    traceId: null,
    requestId: null
};

describe('ClientStateInboxHandler phases', () => {
    it('rejects a disconnect candidate that leaves out the release of the holder record it read', () => {
        const connectedCommand = connectCommand();
        const connected = requireWrite(
            computeClientMutation({ command: connectedCommand, read: emptyRead(connectedCommand) })
        );
        const command = disconnectCommand();
        const read = readAfterWrite(command, connected);
        const context = createContext<ClientStateWritten>({
            type: AppInboxType.CLIENT_SESSION_DISCONNECT,
            resourceId: 'missing-holder-release',
            contextId: 'client-handler-test',
            data: {}
        });
        const completionFacts = { entry: context.entry, completedAtEpochMs: 4_000, finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS };
        const holderRead = recordedHolder(computeAuthorisedWsConnectOperation(authorisedConnectOperationInput()));
        const input = { command, read, completionFacts, holderRead };
        const computed = computeClientMutationOperation(input);
        if (computed.outcome !== 'completed') {
            throw new TypeError('Expected a completed disconnect computation');
        }

        expect(() => assertClientMutationOperation({ ...input, computed: { ...computed, holderRelease: null } }))
            .toThrow(/holderRelease/);
    });

    it('records the holder as one effect after the ticket, nothing over the same record, and refuses another', () => {
        const input = authorisedConnectOperationInput();
        const recorded = computeAuthorisedWsConnectOperation(input);
        const effects = recorded.outcome === 'completed' ? recorded.runtimeBatch.effects : [];
        const stored = recordedHolder(recorded);
        const replay = computeAuthorisedWsConnectOperation({ ...input, holderRead: stored });
        const otherConnection = { ...stored.record.connection, displayName: 'Mallory' };

        expect(effects.slice(0, 2).map((effect) => effect.effectId)).toEqual(['ws-ticket', 'ws-connection-holder']);
        expect(stored.record).toEqual({
            version: 1,
            holderId: input.holderId,
            connection: input.connection,
            expireAtEpochMs: resourceInboxRetryExpiryAtEpochMs(
                input.connection.generationStartedAtEpochMs,
                input.connection.expiresAtEpochMs
            )
        });
        expect(replay.outcome === 'completed' ? replay.runtimeBatch.effects.map((effect) => effect.effectId) : [])
            .toEqual(effects.map((effect) => effect.effectId).filter((effectId) => effectId !== 'ws-connection-holder'));
        expect(() =>
            computeAuthorisedWsConnectOperation({
                ...input,
                holderRead: { ...stored, record: { ...stored.record, connection: otherConnection } }
            })
        ).toThrow(ClientStateRepositoryInvariantCorruptionError);
    });

    it('computes and validates an authorised connect without yielding to the event loop', () => {
        const input = authorisedConnectOperationInput();
        let sentinelFired = false;
        const sentinel = setTimeout(() => {
            sentinelFired = true;
        }, 0);

        const computed = computeAuthorisedWsConnectOperation(input);
        assertAuthorisedWsConnectOperation({ ...input, computed });
        clearTimeout(sentinel);

        expect(sentinelFired).toBe(false);
        expect(
            computed.outcome === 'completed'
                ? computed.writes.flatMap((write) => write.persistence.outboxWrites).filter(({ provenance }) => provenance !== null).length
                : 0
        ).toBeGreaterThan(0);
    });

    it.each(
        [
            { ticketPresent: true, holderLease: 'live', label: 'active', status: 'ok' },
            {
                ticketPresent: true,
                holderLease: 'lapsing',
                label: 'lapsing-holder inactive',
                status: 'inactive'
            },
            {
                ticketPresent: true,
                holderLease: 'lapsed',
                label: 'lost-holder inactive',
                status: 'inactive'
            },
            {
                ticketPresent: true,
                holderLease: 'absent',
                label: 'unregistered-holder inactive',
                status: 'inactive'
            },
            {
                ticketPresent: false,
                holderLease: 'live',
                label: 'ticket-rejected',
                status: 'ticket-rejected'
            },
            {
                ticketPresent: false,
                holderLease: 'lapsed',
                label: 'lost-holder ticket-rejected',
                status: 'ticket-rejected'
            }
        ] as const
    )('keeps every authorised connect $label path read-compute-validate-write ordered', async ({
        ticketPresent,
        holderLease,
        status
    }) => {
        const fixture = createHandlerFixture({ sessionPresent: true, ticketPresent, holderLease });
        const context = createContext<AuthorisedWsClientMutationResult>(
            toAuthorisedWsClientConnectEnqueue({
                authSession: SESSION,
                generationId: CONNECTION.generationId,
                ...PRESENTED_TICKET,
                holderId: TEST_WS_CONNECTION_HOLDER_ID,
                traceId: 'trace-client-state-inbox-handler',
                input: {
                    ...SCOPE,
                    clientInstanceId: CONNECTION.clientInstanceId,
                    connectedAtEpochMs: CONNECTION.generationStartedAtEpochMs,
                    expiresAtEpochMs: CONNECTION.expiresAtEpochMs
                }
            })
        );

        const result = await fixture.handler.writeQueuedAuthorisedWsConnect(
            { connection: CONNECTION, ...PRESENTED_TICKET, holderId: TEST_WS_CONNECTION_HOLDER_ID },
            context
        );

        expect(result.status).toBe(status);
        expect(fixture.actions).toEqual(
            status === 'ok'
                ? [
                    'completion.read',
                    'holder-lease.read',
                    'connect.read',
                    'mutation.compute',
                    'mutation.validate',
                    'transaction',
                    'commit',
                    'mutation.write',
                    'wake',
                    'observe'
                ]
                : [
                    'completion.read',
                    'holder-lease.read',
                    'connect.read',
                    'mutation.compute',
                    'mutation.validate',
                    'transaction',
                    'commit'
                ]
        );
        // The guarded delete is the transaction's first write for every connect that presented a live ticket.
        expect(await fixture.runtimeRepository.findEntry(WS_AUTH_TICKETS_NAMESPACE, authTicketDigestKey(TICKET_DIGEST)))
            .toBeUndefined();
        // An active connect writes its client rows in the ticket's guarded batch, not through the ports.
        expect((await fixture.runtimeRepository.findAllEntries(CLIENT_STATE_SESSIONS_NAMESPACE)).length)
            .toBe(status === 'ok' ? 1 : 0);
    });

    it.each([
        { sessionPresent: true, label: 'existing-session', writesDomain: true },
        { sessionPresent: false, label: 'missing-session', writesDomain: false }
    ])('keeps every authorised disconnect $label path read-compute-validate-write ordered', async ({
        sessionPresent,
        writesDomain
    }) => {
        const fixture = createHandlerFixture({ sessionPresent });
        const input: ClientAuthorisedWsSessionDisconnectAppInboxPayload = {
            connection: CONNECTION,
            disconnectedAtEpochMs: 800,
            reason: 'socket-closed'
        };
        const context = createContext<AuthorisedWsClientMutationResult>(
            toAuthorisedWsClientDisconnectEnqueue(input)
        );

        await fixture.handler.writeQueuedAuthorisedWsDisconnect(input, context);

        expect(fixture.actions).toEqual(
            writesDomain
                ? [
                    'completion.read',
                    'holder.read',
                    'domain.read',
                    'mutation.compute',
                    'mutation.validate',
                    'transaction',
                    'domain.write',
                    'commit',
                    'mutation.write',
                    'observe'
                ]
                : [
                    'completion.read',
                    'holder.read',
                    'domain.read',
                    'mutation.compute',
                    'mutation.validate',
                    'transaction',
                    'commit'
                ]
        );
    });

    it.each([
        { ticket: 'live', expireAtEpochMs: FAR_FUTURE_EPOCH_MS },
        { ticket: 'expired but not yet swept', expireAtEpochMs: NOW_EPOCH_MS - 1 }
    ])('abandons a connect whose ticket row is $ticket by deleting that row, and reads no session', async ({ expireAtEpochMs }) => {
        const fixture = createHandlerFixture({ sessionPresent: true });
        const key = authTicketDigestKey(TICKET_DIGEST);
        await storeHandlerTicket(fixture.runtimeRepository, STORED_TICKET, expireAtEpochMs);

        const result = await fixture.handler.writeQueuedAuthorisedWsConnectAbandon(ABANDON, createAbandonContext());

        expect(result).toEqual({ status: 'inactive', sessionId: SESSION.sessionId, generationId: CONNECTION.generationId });
        expect(await fixture.runtimeRepository.findEntry(WS_AUTH_TICKETS_NAMESPACE, key)).toBeUndefined();
        expect(fixture.actions).toEqual([
            'ticket.read',
            'completion.read',
            'mutation.compute',
            'mutation.validate',
            'transaction',
            'commit'
        ]);
    });

    it.each([
        { differs: 'session', stored: { sessionId: 'mallory-session' } },
        { differs: 'client', stored: { clientId: 'mallory' } }
    ])('spends no ticket whose $differs is not the abandoned connection\'s', async ({ stored }) => {
        const fixture = createHandlerFixture({ sessionPresent: true });
        await storeHandlerTicket(fixture.runtimeRepository, { ...STORED_TICKET, ...stored }, FAR_FUTURE_EPOCH_MS);

        await expect(fixture.handler.writeQueuedAuthorisedWsConnectAbandon(ABANDON, createAbandonContext()))
            .rejects.toMatchObject({ code: 'client-mutation-rejected', status: 400 });

        expect(await fixture.runtimeRepository.findEntry(WS_AUTH_TICKETS_NAMESPACE, authTicketDigestKey(TICKET_DIGEST))).toBeDefined();
        expect(fixture.actions).not.toContain('transaction');
    });

    it('spends no ticket for an abandon whose authority names another session', async () => {
        const fixture = createHandlerFixture({ sessionPresent: true });
        await storeHandlerTicket(fixture.runtimeRepository, STORED_TICKET, FAR_FUTURE_EPOCH_MS);
        const context = createContext<AuthorisedWsClientMutationResult>({
            ...toAuthorisedWsClientConnectAbandonEnqueue(ABANDON),
            authority: toClientMutationIssuedSessionAuthority(
                { ...SESSION, sessionId: 'mallory-session' },
                SCOPE,
                'disconnectAuthorisedWsSession'
            )
        });

        await expect(fixture.handler.writeQueuedAuthorisedWsConnectAbandon(ABANDON, context))
            .rejects.toMatchObject({ code: 'client-mutation-rejected', status: 400 });

        expect(fixture.actions).not.toContain('transaction');
    });

    it('closes the generation of an abandoned connect whose ticket row is gone, reading the ticket before the session', async () => {
        const fixture = createHandlerFixture({ sessionPresent: true });

        const result = await fixture.handler.writeQueuedAuthorisedWsConnectAbandon(ABANDON, createAbandonContext());

        expect(result.status).toBe('ok');
        expect(fixture.actions.slice(0, 4)).toEqual(['ticket.read', 'completion.read', 'holder.read', 'domain.read']);
        expect(fixture.actions).toContain('domain.write');
    });

    it('leaves a ticket issued again to its own connect and closes the generation of the abandoned one', async () => {
        const fixture = createHandlerFixture({ sessionPresent: true });
        const issuedAgain = { ...STORED_TICKET, issuedAtEpochMs: STORED_TICKET.issuedAtEpochMs + 3_600_000 };
        await storeHandlerTicket(fixture.runtimeRepository, issuedAgain, FAR_FUTURE_EPOCH_MS);

        const result = await fixture.handler.writeQueuedAuthorisedWsConnectAbandon(ABANDON, createAbandonContext());

        expect(result.status).toBe('ok');
        expect(await fixture.runtimeRepository.findEntry(WS_AUTH_TICKETS_NAMESPACE, authTicketDigestKey(TICKET_DIGEST))).toBeDefined();
        expect(fixture.actions.slice(0, 4)).toEqual(['ticket.read', 'completion.read', 'holder.read', 'domain.read']);
        expect(fixture.actions).toContain('domain.write');
    });

    it('reads every expiry candidate before computing and validates the aggregate before writing', async () => {
        const candidates = [expiryCandidate('session-1'), expiryCandidate('session-2')];
        const fixture = createHandlerFixture({
            sessionPresent: true,
            expiryCandidates: candidates
        });
        const context = createContext<readonly ClientStateWritten[]>({
            type: AppInboxType.CLIENT_EXPIRED_SESSIONS,
            resourceId: 'expire-client-sessions',
            contextId: 'expire-client-sessions',
            senderId: SERVICE_ID,
            authority: toClientMutationSystemAuthority(SERVICE_ID),
            data: { atEpochMs: NOW_EPOCH_MS, afterKey: null }
        });

        await fixture.handler.writeQueuedExpiredSessionCommands(context, {
            atEpochMs: NOW_EPOCH_MS,
            afterKey: null
        });

        expect(fixture.actions).toEqual([
            'completion.read',
            'expiry.read',
            'domain.read',
            'domain.read',
            'mutation.compute',
            'mutation.validate',
            'transaction',
            'domain.write',
            'domain.write',
            'commit',
            'mutation.write',
            'mutation.write',
            'observe',
            'observe'
        ]);
    });

    it('wakes the owning queue after an expiry page that writes its successor', async () => {
        const fixture = createHandlerFixture({
            sessionPresent: true,
            expiryCandidates: [expiryCandidate('session-1')],
            nextAfterKey: 'next-session-page'
        });
        const input = { atEpochMs: NOW_EPOCH_MS, afterKey: null } as const;
        const context = createContext<readonly ClientStateWritten[]>({
            type: AppInboxType.CLIENT_EXPIRED_SESSIONS,
            resourceId: 'expire-client-sessions-with-successor',
            contextId: 'expire-client-sessions',
            senderId: SERVICE_ID,
            authority: toClientMutationSystemAuthority(SERVICE_ID),
            data: input
        });

        await fixture.handler.writeQueuedExpiredSessionCommands(context, input);

        expect(fixture.continuationWriteCount()).toBe(1);
        expect(fixture.actions.slice(-2)).toEqual(['observe', 'wake']);
    });

    it('bounds expiry writes per outer attempt and performs no inner conflict retry', async () => {
        const pageSize = CLIENT_EXPIRED_SESSION_PAGE_SIZE;
        const fixture = createHandlerFixture({
            sessionPresent: true,
            expiryCandidates: Array.from(
                { length: pageSize },
                (_, index) => expiryCandidate(`session-${index}`)
            ),
            nextAfterKey: 'next-session-page',
            failFirstExpiryTransactionAtWrite: pageSize
        });
        const input = { atEpochMs: NOW_EPOCH_MS, afterKey: null } as const;
        const context = createContext<readonly ClientStateWritten[]>({
            type: AppInboxType.CLIENT_EXPIRED_SESSIONS,
            resourceId: 'bounded-expire-client-sessions',
            contextId: 'expire-client-sessions',
            senderId: SERVICE_ID,
            authority: toClientMutationSystemAuthority(SERVICE_ID),
            data: input
        });

        await expect(
            fixture.handler.writeQueuedExpiredSessionCommands(context, input)
        ).rejects.toBeInstanceOf(RuntimeStateWriteConflictError);

        expect(fixture.pageReadCount()).toBe(1);
        expect(fixture.pageReads).toEqual([input]);
        expect(fixture.writesByTransaction).toEqual([pageSize]);
        expect(fixture.continuationWriteCount()).toBe(0);

        await expect(
            fixture.handler.writeQueuedExpiredSessionCommands(context, input)
        ).resolves.toHaveLength(pageSize);

        expect(fixture.pageReadCount()).toBe(2);
        expect(fixture.pageReads).toEqual([input, input]);
        expect(fixture.writesByTransaction).toEqual([pageSize, pageSize]);
        expect(
            fixture.writesByTransaction.every((writes) => writes <= pageSize)
        ).toBe(true);
        expect(fixture.continuationWriteCount()).toBe(1);
        expect(fixture.continuationEntries).toHaveLength(1);
        expect(fixture.continuationEntries[0]?.key.resourceId).toBe(
            toAppQueueKey({
                topicId: AppInboxType.CLIENT_EXPIRED_SESSIONS,
                resourceId: `expire-client-sessions:${NOW_EPOCH_MS}:next-session-page`,
                contextId: 'expire-client-sessions'
            }).resourceId
        );
        expect(
            readClientExpiryTestEnqueueData<ClientExpiredSessionPageInput>(
                fixture.continuationEntries[0]!
            )
        ).toEqual({ atEpochMs: NOW_EPOCH_MS, afterKey: 'next-session-page' });
    });

    it('keeps the ordinary command path read-compute-validate-write ordered', async () => {
        const fixture = createHandlerFixture({ sessionPresent: true });
        const context = createContext<ClientStateWritten>({
            type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
            resourceId: 'upsert-alice',
            contextId: 'app-1:workspace-1:alice',
            senderId: 'alice',
            authority: toClientMutationIssuedSessionAuthority(
                SESSION,
                SCOPE,
                'upsertPrincipal'
            ),
            data: {}
        });

        await fixture.handler.writeQueuedCommand(
            context,
            toUpsertClientPrincipalMutationInput({
                scope: SCOPE,
                principalId: 'alice',
                request: { username: 'alice', requestId: 'upsert-alice' },
                defaultCommandId: 'upsert-alice'
            })
        );

        expect(fixture.actions).toEqual([
            'completion.read',
            'domain.read',
            'mutation.compute',
            'mutation.validate',
            'transaction',
            'domain.write',
            'commit',
            'mutation.write',
            'observe'
        ]);
    });

    it.each([
        {
            actorPrincipalId: 'other-principal',
            actorSessionId: null,
            path: 'command.input.actorPrincipalId',
            message: 'Client mutation actor principal differs from durable authority.'
        },
        {
            actorPrincipalId: null,
            actorSessionId: 'other-session',
            path: 'command.input.actorSessionId',
            message: 'Client mutation actor session differs from durable authority.'
        }
    ])('rejects $path at the handler policy boundary before writing', async ({ actorPrincipalId, actorSessionId, message }) => {
        const fixture = createHandlerFixture({ sessionPresent: false });
        const original = connectCommand('rejected-actor');
        if (original.operation !== 'connectSession') {
            throw new Error('Expected a connect command');
        }
        const context = createContext<ClientStateWritten>({
            type: AppInboxType.CLIENT_SESSION_CONNECT,
            contextId: 'test-context',
            resourceId: original.commandId,
            authority: original.authority,
            data: {}
        });
        const input = { ...original, input: { ...original.input, actorPrincipalId, actorSessionId } };

        await expect(fixture.handler.writeQueuedCommand(context, input)).rejects.toMatchObject({
            code: 'client-mutation-rejected',
            status: 400,
            message
        });
        expect(fixture.writesByTransaction).toEqual([]);
    });

    it('does not enter the transaction when mutation policy validation returns issues', async () => {
        const fixture = createHandlerFixture({
            authoritySessionClientId: 'mallory',
            sessionPresent: true
        });
        const context = createContext<ClientStateWritten>({
            type: AppInboxType.CLIENT_PRINCIPAL_UPSERT,
            resourceId: 'reject-mismatched-authority',
            contextId: 'app-1:workspace-1:alice',
            senderId: 'alice',
            authority: toClientMutationIssuedSessionAuthority(
                SESSION,
                SCOPE,
                'upsertPrincipal'
            ),
            data: {}
        });

        await expect(
            fixture.handler.writeQueuedCommand(
                context,
                toUpsertClientPrincipalMutationInput({
                    scope: SCOPE,
                    principalId: 'alice',
                    request: { username: 'alice', requestId: 'reject-mismatched-authority' },
                    defaultCommandId: 'reject-mismatched-authority'
                })
            )
        ).rejects.toMatchObject({ code: 'client-mutation-rejected', status: 400 });

        expect(fixture.actions).toEqual([
            'completion.read',
            'domain.read',
            'mutation.compute',
            'mutation.validate'
        ]);
        expect(fixture.writesByTransaction).toEqual([]);
    });
});

interface HandlerFixtureOptions {
    readonly authoritySessionClientId?: string;
    readonly ticketPresent?: boolean;
    readonly expiryCandidates?: readonly ClientSessionExpiryCandidate[];
    readonly failFirstExpiryTransactionAtWrite?: number;
    /** The state of the connect's holder lease; every holder reads live unless the case names the fence. */
    readonly holderLease?: WsConnectionHolderLease['state'];
    readonly nextAfterKey?: string | null;
    readonly sessionPresent: boolean;
}

interface ClientHandlerFixture {
    readonly actions: string[];
    readonly runtimeRepository: FakeRuntimeStateRepository;
    readonly continuationEntries: readonly ResourceEntry[];
    readonly continuationWriteCount: () => number;
    readonly handler: ClientStateInboxHandler;
    readonly pageReads: readonly ClientExpiredSessionPageInput[];
    readonly pageReadCount: () => number;
    readonly writesByTransaction: number[];
}

function createHandlerFixture(options: HandlerFixtureOptions): ClientHandlerFixture {
    const actions: string[] = [];
    const continuationEntries: ResourceEntry[] = [];
    const pageReads: ClientExpiredSessionPageInput[] = [];
    const writesByTransaction: number[] = [];
    const runtimeRepository = new FakeRuntimeStateRepository();
    const handler = new ClientStateInboxHandler({
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        mutationService: createHandlerMutationService(options, { actions, writesByTransaction, runtimeRepository }),
        connectionHolders: {
            readGenerationRecord: async () => {
                actions.push('holder.read');
                return null;
            }
        },
        holderLeases: {
            readHolderLeases: async (holderIds) => {
                actions.push('holder-lease.read');
                return holderIds.map((holderId) => toTestWsConnectionHolderLease(holderId, options.holderLease ?? 'live'));
            }
        },
        wsTickets: {
            readStoredWsTicket: async (ticketDigest) => {
                actions.push('ticket.read');
                return await new AuthSessionRepository(runtimeRepository).readStoredWebSocketTicketByDigestEntry(ticketDigest);
            }
        },
        expiryCandidates: {
            readExpiredSessionPage: async (input) => {
                actions.push('expiry.read');
                pageReads.push(input);
                return {
                    candidates: options.expiryCandidates ?? [],
                    nextAfterKey: options.nextAfterKey ?? null
                };
            }
        },
        expiryContinuationWriter: {
            write: async (_transaction, computed) => {
                actions.push('continuation.write');
                continuationEntries.push(computed.entry);
            }
        },
        snapshotObserver: {
            observeSnapshot: async (snapshot) => {
                actions.push('observe');
                return snapshot;
            }
        },
        transactionWriter: createHandlerTransactionWriter({ actions, writesByTransaction }, runtimeRepository),
        mutationTiming: {
            serviceId: SERVICE_ID,
            sink: (event) => actions.push(event.operation)
        },
        wakeQueue: () => actions.push('wake'),
        serviceId: SERVICE_ID,
        wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
        disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS
    });
    return {
        actions,
        runtimeRepository,
        continuationEntries,
        continuationWriteCount: () => continuationEntries.length,
        handler,
        pageReads,
        pageReadCount: () => pageReads.length,
        writesByTransaction
    };
}

interface ClientHandlerMutationObservations {
    readonly actions: string[];
    readonly writesByTransaction: number[];
}

interface ClientHandlerMutationServiceObservations extends ClientHandlerMutationObservations {
    readonly runtimeRepository: FakeRuntimeStateRepository;
}

function createHandlerMutationService(
    options: HandlerFixtureOptions,
    { actions, writesByTransaction, runtimeRepository }: ClientHandlerMutationServiceObservations
): ClientStateInboxHandler.Input['mutationService'] {
    const readMutation = (command: ClientMutationCommand): ClientMutationRead => {
        const read = clientMutationRead(command, options.sessionPresent);
        return options.authoritySessionClientId && read.authoritySession
            ? {
                ...read,
                authoritySession: {
                    ...read.authoritySession,
                    clientId: options.authoritySessionClientId
                }
            }
            : read;
    };
    return {
        read: async (command: ClientMutationCommand): Promise<ClientMutationRead> => {
            actions.push('domain.read');
            return readMutation(command);
        },
        readAuthorisedWsConnect: async ({ command, ticketClaim }) => {
            actions.push('connect.read');
            const ticket = await readHandlerTicket(runtimeRepository, ticketClaim.ticketDigest, options.ticketPresent ?? true);
            return {
                ticket,
                holder: null,
                mutation: readMutation(command)
            };
        },
        write: async (_transaction: PSqlSql, computed: ClientMutationComputedWrite) => {
            actions.push('domain.write');
            const transactionIndex = writesByTransaction.length - 1;
            writesByTransaction[transactionIndex] = (writesByTransaction[transactionIndex] ?? 0) + 1;
            if (
                writesByTransaction.length === 1 &&
                writesByTransaction[transactionIndex] ===
                    options.failFirstExpiryTransactionAtWrite
            ) {
                throw new RuntimeStateWriteConflictError();
            }
            return computed.receipt;
        }
    };
}

/** The live ticket the connect consumes: stored when read, so the transaction's guarded delete finds its revision. */
async function readHandlerTicket(
    runtimeRepository: FakeRuntimeStateRepository,
    ticketDigest: string,
    ticketPresent: boolean
): Promise<AuthWsTicketConsumptionRead> {
    const ticket = STORED_TICKET;
    const session: PersistedAuthSession = {
        clientId: SESSION.clientId,
        username: SESSION.username,
        sessionId: SESSION.sessionId,
        accessTokenDigest: ticket.accessTokenDigest,
        issuedAtEpochMs: SESSION.issuedAtEpochMs,
        expiresAtEpochMs: SESSION.expiresAtEpochMs
    };
    const storedSession = {
        entry: {
            key: `session=${SESSION.sessionId}`,
            value: JSON.stringify(session),
            expireAtTimestamp: session.expiresAtEpochMs,
            updatedTimestamp: '2026-08-05T12:00:00.000Z',
            revision: 0
        },
        value: session
    };
    if (!ticketPresent) {
        return { ticket: null, session: storedSession };
    }
    const key = authTicketDigestKey(ticketDigest);
    await storeHandlerTicket(runtimeRepository, ticket, FAR_FUTURE_EPOCH_MS);
    const entry = await runtimeRepository.findEntry(WS_AUTH_TICKETS_NAMESPACE, key);
    return { ticket: entry === undefined ? null : { entry, value: ticket }, session: storedSession };
}

async function storeHandlerTicket(
    runtimeRepository: FakeRuntimeStateRepository,
    ticket: PersistedWebSocketTicket,
    expireAtTimestamp: number
): Promise<void> {
    await runtimeRepository.upsert({
        namespace: WS_AUTH_TICKETS_NAMESPACE,
        key: authTicketDigestKey(ticket.ticketDigest),
        value: JSON.stringify(ticket),
        expireAtTimestamp
    });
}

function createHandlerTransactionWriter(
    { actions, writesByTransaction }: ClientHandlerMutationObservations,
    runtimeRepository: FakeRuntimeStateRepository
): ClientStateInboxHandler.Input['transactionWriter'] {
    const database = createAppInboxTestDatabase(new TestResourceInbox(), new TestResourceInboxResults(), {
        runtimeRepository
    });
    return {
        readCompletionFacts: (context) => {
            actions.push('completion.read');
            return { entry: context.entry, completedAtEpochMs: NOW_EPOCH_MS, finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS };
        },
        writeComputedMutation: async (_context, computed, write) => {
            actions.push('transaction');
            writesByTransaction.push(0);
            await database.begin(write);
            actions.push('commit');
            return computed.durableResult;
        }
    };
}

function clientMutationRead(
    command: ClientMutationCommand,
    sessionPresent: boolean
): ClientMutationRead {
    const base: ClientMutationRead = {
        authoritySession: command.authority.kind === 'issued-session'
            ? persistedSession(command)
            : null,
        idempotency: null,
        principal: null,
        instance: null,
        session: null,
        expiredSessionEntry: null,
        snapshot: null,
        receiptEvent: null,
        audienceObservedAtEpochMs: command.facts.nowEpochMs,
        audienceGroupMemberships: [],
        partyMemberView: null,
        friendsPresence: null,
        viewWatchCleanup: null,
        audienceCoMemberSessions: []
    };
    if (!sessionPresent || !requiresCurrentSession(command)) {
        return base;
    }
    return currentSessionRead(command, base);
}

type CurrentSessionCommand = Extract<ClientMutationCommand, { operation: 'disconnectSession' | 'disconnectAuthorisedWsSession' | 'expireSession'; }>;

function requiresCurrentSession(command: ClientMutationCommand): command is CurrentSessionCommand {
    return command.operation === 'disconnectSession' ||
        command.operation === 'disconnectAuthorisedWsSession' ||
        command.operation === 'expireSession';
}

function currentSessionRead(
    command: CurrentSessionCommand,
    base: ClientMutationRead
): ClientMutationRead {
    const principal = currentPrincipal(command);
    const instance = currentInstance(command);
    const session = currentSession(command);
    return {
        ...base,
        principal: runtimeStateEntryValue('client-principal', principal),
        instance: runtimeStateEntryValue('client-instance', instance),
        session: runtimeStateEntryValue('client-session', session),
        snapshot: currentSnapshot(principal, instance, session)
    };
}

function currentPrincipal(command: CurrentSessionCommand): ClientPrincipal {
    return {
        ...command.aggregateRef,
        username: command.aggregateRef.principalId,
        displayName: null,
        avatarUrl: null,
        authProvider: null,
        externalSubjectId: null,
        status: 'active',
        roles: [],
        metadata: {},
        snapshotVersion: 1,
        profileVersion: 1,
        presenceVersion: 1,
        created: CURRENT_AUDIT,
        updated: CURRENT_AUDIT,
        disabled: null,
        deleted: null,
        lastSeenAtEpochMs: 700
    };
}

function currentInstance(command: CurrentSessionCommand): ClientInstance {
    return {
        ...command.aggregateRef,
        clientInstanceId: command.clientInstanceId,
        status: 'active',
        platform: 'web',
        deviceLabel: null,
        appVersion: null,
        userAgent: null,
        capabilities: ['ws'],
        registered: CURRENT_AUDIT,
        updated: CURRENT_AUDIT,
        revoked: null
    };
}

function currentSession(command: CurrentSessionCommand): ClientSession {
    const expiresAtEpochMs = command.operation === 'expireSession'
        ? command.input.observedExpiresAtEpochMs
        : command.input.expiresAtEpochMs ?? CONNECTION.expiresAtEpochMs;
    return {
        ...command.aggregateRef,
        clientInstanceId: command.clientInstanceId,
        sessionId: command.sessionId,
        generationId: command.input.generationId,
        generationVersion: command.operation === 'expireSession'
            ? command.input.generationVersion
            : 1,
        status: 'active',
        presenceState: 'online',
        transport: 'ws',
        connectionId: command.input.generationId,
        authenticatedAtEpochMs: 500,
        connectedAtEpochMs: 600,
        lastHeartbeatAtEpochMs: 700,
        expiresAtEpochMs,
        disconnectedAtEpochMs: null,
        disconnectReason: null
    };
}

function currentSnapshot(
    principal: ClientPrincipal,
    instance: ClientInstance,
    session: ClientSession
): ClientSnapshot {
    return {
        stateRevision: 1,
        principal,
        instances: [instance],
        activeSessions: [session],
        isOnline: true,
        activeSessionCount: 1,
        lastSeenAtEpochMs: 700
    };
}

function runtimeStateEntryValue<T>(key: string, value: T): RuntimeStateEntryValue<T> {
    return {
        entry: {
            key,
            value: JSON.stringify(value),
            expireAtTimestamp: 10_000,
            updatedTimestamp: '1970-01-01T00:00:01.000Z',
            revision: 1
        },
        value
    };
}

function persistedSession(command: ClientMutationCommand): PersistedAuthSession {
    if (command.authority.kind !== 'issued-session') {
        throw new TypeError('Expected issued-session command authority');
    }
    return {
        clientId: command.authority.principalId,
        username: command.authority.principalId,
        sessionId: command.authority.sessionId,
        accessTokenDigest: 'sha256:test',
        issuedAtEpochMs: command.authority.sessionIssuedAtEpochMs,
        expiresAtEpochMs: command.authority.sessionExpiresAtEpochMs
    };
}

function createAbandonContext(): AppInboxMessageContext<AuthorisedWsClientMutationResult> {
    return createContext<AuthorisedWsClientMutationResult>(toAuthorisedWsClientConnectAbandonEnqueue(ABANDON));
}

/** The holder record a completed connect inserts, as the next read of its row finds it. */
function recordedHolder(connected: AuthorisedWsConnectOperationComputed): WsConnectionHolderRecordEntry {
    const holder = connected.outcome === 'completed'
        ? connected.runtimeBatch.effects.find((effect) => effect.effectId === 'ws-connection-holder')
        : undefined;
    if (holder?.operation !== 'insert') {
        throw new Error('Expected the connect to insert its holder record');
    }
    return decodeWsConnectionHolderRecordEntry({
        key: holder.key,
        value: holder.value,
        expireAtTimestamp: holder.expireAtTimestamp,
        updatedTimestamp: '2026-08-05T12:00:00.000Z',
        revision: 0
    });
}

function expiryCandidate(sessionId: string): ClientSessionExpiryCandidate {
    return {
        ...SCOPE,
        principalId: 'alice',
        clientInstanceId: 'browser',
        sessionId,
        generationId: `generation-${sessionId}`,
        generationVersion: 1,
        observedExpiresAtEpochMs: 900
    };
}

function createContext<Result>(
    enqueue: AppInboxEnqueue
): AppInboxMessageContext<Result> {
    const resourceId = enqueue.resourceId ?? 'client-handler-test';
    const entry: ResourceEntry = {
        key: {
            topicId: enqueue.topicId ?? 'app-inbox.client-state',
            resourceId,
            contextId: enqueue.contextId ?? 'client-handler-test'
        },
        resource: JSON.stringify(enqueue),
        typeId: EnqueuedType.APP_INBOX,
        audit: {
            date: Temporal.PlainTime.from('12:00:00'),
            createdBy: SERVICE_ID,
            createdTs: Temporal.PlainDateTime.from('2026-08-05T12:00:00'),
            expiryTs: NEVER_EXPIRE_TS
        },
        status: EntityStatus.RESERVED,
        dequeueAudit: { attempts: 1 },
        db: { id: '1' }
    };
    return {
        enqueue,
        message: {
            id: {
                v: 4,
                msgId: resourceId,
                ts: NOW_EPOCH_MS,
                senderId: enqueue.senderId ?? SERVICE_ID,
                traceId: 'trace-client-state-inbox-handler'
            },
            route: { ...entry.key },
            payload: {
                typeId: enqueue.type,
                contentType: 'application/json',
                resource: entry.resource
            }
        },
        entry,
        attemptTelemetry: computeResourceInboxAttempt({
            entry,
            selectedLane: Reservator.NEW,
            selectedAtEpochMs: Number(entry.audit.createdTs.toZonedDateTime('UTC').epochMilliseconds),
            selectedDueAtEpochMs: undefined,
            reservationLeaseMs: 60_000
        }).telemetry,
        encodeResult: (result) => encodeAppInboxResult(result, 'Client handler test result')
    };
}
