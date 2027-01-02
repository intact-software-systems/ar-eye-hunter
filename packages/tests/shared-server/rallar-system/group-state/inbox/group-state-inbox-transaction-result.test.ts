import { Temporal } from '@js-temporal/polyfill';
import { Reservator } from '@shared/queuebox/dequeue/dequeue-controller.ts';
import { computeResourceInboxAttempt } from '@shared/queuebox/resource-inbox/resource-inbox-attempt-telemetry.ts';
import {
    describe,
    expect,
    it
} from 'vitest';

import type { PSqlParameter, PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { decodeAppInboxEnqueue } from '@shared-server/rallar-system/app-inbox/app-inbox-command-decoding.ts';
import {
    AppInboxType,
    type AppInboxAttemptMetadata,
    type AppInboxMessageContext
} from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { encodeAppInboxResult } from '@shared-server/rallar-system/app-inbox/app-inbox-registration-codecs.ts';
import type {
    AppInboxCompletionComputed,
    AppInboxCompletionFacts
} from '@shared-server/rallar-system/app-inbox/handler/app-inbox-completion-computation.ts';
import type { GroupMutationIngress } from '@shared-server/rallar-system/group-state/group-state-service-contracts.ts';
import {
    GroupStateInboxHandler,
    type GroupStateInboxHandlerDependencies
} from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-handler.ts';
import { decodeGroupStateWritten } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-result-codec.ts';
import type { GroupStateInboxDurableResult } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-result.ts';
import {
    decodeJsonWireValue,
    type JsonWireObject,
    type JsonWireValue
} from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { createGroupStateTransactionBoundaryHarness } from './group-state-transaction-boundary-fixture.ts';

const EXPECTED_CREATE_GROUP_DURABLE_JSON = '{"status":"created","result":{"snapshot":' +
    '{"causalRevision":{"groupRevision":1,"presenceRevision":0},' +
    '"group":{"applicationId":"ar-eye-hunter","workspaceId":"default",' +
    '"groupId":"transaction-boundary-room","slug":null,' +
    '"displayName":"Transaction boundary room","description":null,"kind":"room",' +
    '"status":"active","joinMode":"open","maxMembers":null,' +
    '"maxSessionsPerMember":null,"metadata":{},"activeMemberCount":1,' +
    '"ownerPrincipalId":"owner","snapshotVersion":1,"metadataVersion":1,' +
    '"rosterVersion":1,"presenceVersion":0,"created":{"atEpochMs":1785628800000,' +
    '"actor":{"kind":"session","sessionId":"owner-session","principalId":"owner"},' +
    '"reason":null,"traceId":"trace-group-state-transaction-boundary","requestId":"create-transaction-boundary-room"},' +
    '"updated":{"atEpochMs":1785628800000,"actor":{"kind":"session",' +
    '"sessionId":"owner-session","principalId":"owner"},"reason":null,' +
    '"traceId":"trace-group-state-transaction-boundary","requestId":"create-transaction-boundary-room"},' +
    '"archived":null,"deleted":null,"expiresAtEpochMs":null,' +
    '"emptySinceEpochMs":null,"purgeAfterEpochMs":null,' +
    '"lifecycleState":"active","formationEpoch":0,"formationAttemptCount":0,"lastFormationOutcome":null,"establishmentStartedAtEpochMs":null,"formationElectorate":["owner"],"acceptedLayoutIdentity":null,"transportState":"flowing","memberPolicy":{"maxConcurrentEdgeSetups":64,"transports":"rtc-and-ws"},"activationStatus":null},"members":[' +
    '{"applicationId":"ar-eye-hunter","workspaceId":"default",' +
    '"groupId":"transaction-boundary-room","principalId":"owner","role":"owner",' +
    '"status":"active","joined":{"atEpochMs":1785628800000,' +
    '"actor":{"kind":"session","sessionId":"owner-session","principalId":"owner"},' +
    '"reason":null,"traceId":"trace-group-state-transaction-boundary","requestId":"create-transaction-boundary-room"},' +
    '"updated":{"atEpochMs":1785628800000,"actor":{"kind":"session",' +
    '"sessionId":"owner-session","principalId":"owner"},"reason":null,' +
    '"traceId":"trace-group-state-transaction-boundary","requestId":"create-transaction-boundary-room"},"left":null,' +
    '"removed":null,"banned":null,"invitedByPrincipalId":null,' +
    '"invitationExpiresAtEpochMs":null}],"activeSessions":[],"memberCount":1,' +
    '"onlineMemberCount":0,"publicationGrants":[]},"event":{"applicationId":"ar-eye-hunter",' +
    '"workspaceId":"default","groupId":"transaction-boundary-room",' +
    '"eventId":"group-event:358dab796e3aed8c6de7fcf079567a7368e7fce0521423d093dbccf8a29d47a5",' +
    '"eventType":"group-created","snapshotVersion":1,' +
    '"causalRevision":{"groupRevision":1,"presenceRevision":0},' +
    '"occurredAtEpochMs":1785628800000,"actor":{"kind":"session",' +
    '"sessionId":"owner-session","principalId":"owner"},"reason":null,' +
    '"traceId":"trace-group-state-transaction-boundary","requestId":"create-transaction-boundary-room","payload":{}}}}';

describe('group-state AppInbox transaction result boundary', () => {
    it('persists the exact durable result without a handler-owned cache effect', async () => {
        const harness = await createGroupStateTransactionBoundaryHarness();

        const created = await harness.handler.writeQueuedGroupStateMutation(harness.context);
        if (!('status' in created) || created.status !== 'created') {
            throw new TypeError('createGroup must resolve to a created group-state write.');
        }

        const persisted = await harness.results.findByKey(harness.context.entry.key);
        expect(persisted?.status).toBe(EntityStatus.COMPLETED);
        expect(persisted?.resource).toBe(EXPECTED_CREATE_GROUP_DURABLE_JSON);
        expect(persisted?.resource).not.toContain('committedSnapshot');
        if (!persisted) {
            throw new TypeError('Expected the completed group-state result entry.');
        }
        const decodedDurableResult = decodeGroupStateWritten(
            decodeJsonWireValue(JSON.parse(persisted.resource), 'Persisted group-state result')
        );
        expect(decodedDurableResult).toEqual(created);
        expect(harness.transactionWriter.read(harness.context)).toMatchObject({
            state: 'transaction-finalized',
            entry: { key: harness.context.entry.key, status: EntityStatus.COMPLETED }
        });
        expect(harness.observedSnapshots).toEqual([]);
        expect(harness.readWakeCount()).toBe(1);
        expect([...harness.outboxEntries.values()].map((row) => row.key.topicId).sort()).toEqual(['app-outbox.group-presence-summary', 'view.invalidated']);
    });

    it('records one formation mutation metric only after the commit succeeds', async () => {
        const harness = await createGroupStateTransactionBoundaryHarness();

        expect(harness.formationMutationEvents).toEqual([]);
        await harness.handler.writeQueuedGroupStateMutation(harness.context);

        expect(harness.formationMutationEvents).toEqual([{ operation: 'createGroup', outcome: 'write' }]);
    });

    it('rejects predecessor fields in ingress facts before starting the mutation transaction', async () => {
        const harness = await createGroupStateTransactionBoundaryHarness();
        const authority = requireJsonWireObject(
            harness.context.enqueue.authority,
            'Mutation ingress authority'
        );
        const facts = requireJsonWireObject(authority.facts, 'Mutation ingress facts');
        const malformedContext = {
            ...harness.context,
            enqueue: {
                ...harness.context.enqueue,
                authority: {
                    ...authority,
                    facts: { ...facts, predecessorAttemptCount: 1 }
                }
            }
        };

        await expect(
            harness.handler.writeQueuedGroupStateMutation(malformedContext)
        ).rejects.toThrow('App inbox group mutation ingress is malformed.');
        expect(harness.reachedStages).toEqual([]);
        expect(await harness.repository.readSnapshot(harness.groupRef)).toBeUndefined();
    });

    it('rejects ingress facts that omit current capacity policy', async () => {
        const harness = await createGroupStateTransactionBoundaryHarness();
        const authority = requireJsonWireObject(
            harness.context.enqueue.authority,
            'Mutation ingress authority'
        );
        const facts = requireJsonWireObject(authority.facts, 'Mutation ingress facts');
        const { capacity: _capacity, ...factsWithoutCapacity } = facts;
        const malformedContext = {
            ...harness.context,
            enqueue: {
                ...harness.context.enqueue,
                authority: { ...authority, facts: factsWithoutCapacity }
            }
        };

        await expect(
            harness.handler.writeQueuedGroupStateMutation(malformedContext)
        ).rejects.toThrow('App inbox group mutation ingress is malformed.');
        expect(harness.reachedStages).toEqual([]);
        expect(await harness.repository.readSnapshot(harness.groupRef)).toBeUndefined();
    });

    it('persists an inactive presence result once without active mutation effects', async () => {
        const actions: string[] = [];
        const transactionWriter: GroupStateInboxHandlerDependencies['transactionWriter'] = {
            readCompletionFacts: (context: AppInboxAttemptMetadata): AppInboxCompletionFacts => {
                actions.push('completion');
                return { entry: context.entry, completedAtEpochMs: context.message.id.ts, finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS };
            },
            readEntryCompletionFacts: () => {
                throw new Error('A presence connect finishes no other row');
            },
            writeComputedMutation: async <Result>(
                _context: AppInboxAttemptMetadata,
                computed: AppInboxCompletionComputed<Result>,
                write: (transaction: PSqlSql) => Promise<void>
            ): Promise<Result> => {
                actions.push('inactive-transaction');
                await write(createUnusedTransaction());
                return computed.durableResult;
            }
        };
        const handler = new GroupStateInboxHandler({
            mutationService: {
                read: async () => {
                    throw new Error('Inactive presence discards its group mutation read');
                },
                readWithSnapshot: async () => {
                    throw new Error('Presence connect must not read a group snapshot');
                },
                compute: () => {
                    throw new Error('Inactive presence must not compute a group mutation');
                },
                validate: () => {
                    throw new Error('Inactive presence must not validate a group mutation');
                },
                write: async () => {
                    throw new Error('Inactive presence must not write group mutation state');
                }
            },
            sessionGenerationLifecycle: {
                read: async (identity) => ({
                    identity,
                    key: 'closed-lifecycle',
                    revision: null,
                    persistedExpireAtEpochMs: null,
                    state: null
                }),
                isObservedAtClosed: () => true,
                isGenerationRecordedClosed: () => true,
                computeClosed: () => {
                    throw new Error('Presence connect must not compute a close state');
                },
                computeConnectGuard: () => {
                    throw new Error('Inactive presence must not compute a connect guard');
                },
                write: async () => {
                    throw new Error('Inactive presence must not write lifecycle state');
                }
            },
            resultReader: {
                readEvent: async () => {
                    throw new Error('Inactive presence must not read an event');
                }
            },
            transactionWriter,
            getAttemptsWaitingBehind: () => [],
            observeSnapshot: async (snapshot) => snapshot,
            publicationTiming: undefined,
            wakeQueue: () => actions.push('wake'),
            nowEpochMs: () => 2_000
        });
        const authority: GroupMutationIngress = {
            authorityProof: {
                version: 1,
                principalId: 'owner',
                sessionId: 'inactive-session',
                sessionIssuedAtEpochMs: 1_000,
                sessionExpiresAtEpochMs: 61_000,
                commandMac: 'a'.repeat(64)
            },
            descriptor: {
                operation: 'connectPresence',
                scope: {
                    applicationId: 'ar-eye-hunter',
                    workspaceId: 'default'
                },
                groupId: 'inactive-group',
                targetPrincipalId: null,
                sessionId: 'inactive-session',
                request: {
                    requestId: 'inactive-request',
                    actorPrincipalId: 'owner',
                    actorSessionId: 'inactive-session',
                    principalId: 'owner',
                    generationId: 'inactive-generation',
                    connectionGenerationId: 'inactive-ws-generation',
                    publicationKey: null,
                    connectedAtEpochMs: 1_000,
                    lastHeartbeatAtEpochMs: 1_000,
                    expiresAtEpochMs: 61_000
                }
            },
            command: {
                operation: 'connectPresence',
                aggregateRef: {
                    applicationId: 'ar-eye-hunter',
                    workspaceId: 'default',
                    groupId: 'inactive-group'
                },
                commandId: 'inactive-command',
                requestId: 'inactive-request',
                sessionId: 'inactive-session',
                input: {
                    principalId: 'owner',
                    generationId: 'inactive-generation',
                    connectionGenerationId: 'inactive-ws-generation',
                    publicationKey: null,
                    connectedAtEpochMs: 1_000,
                    lastHeartbeatAtEpochMs: 1_000,
                    expiresAtEpochMs: 61_000,
                    actorPrincipalId: 'owner',
                    actorSessionId: 'inactive-session',
                    reason: null
                }
            },
            facts: {
                nowEpochMs: 2_000,
                expireAtEpochMs: 604_802_000,
                serviceId: 'server-1',
                eventId: 'event-1',
                commandHash: `sha256:${'a'.repeat(64)}`,
                resolvedJoinCode: null,
                joinCodeVerifier: null,
                internalAuthority: 'none',
                capacity: { defaultMaxMembers: null },
                authenticatedAuthority: { principalId: 'owner', sessionId: 'inactive-session' }
            },
            causalToken: 'causal-token',
            queueResourceId: 'inactive-queue-resource'
        };
        const enqueue = decodeAppInboxEnqueue({
            type: AppInboxType.GROUP_PRESENCE_CONNECT,
            resourceId: 'inactive-command',
            contextId: 'inactive-group',
            authority,
            data: { requestId: 'inactive-request' }
        });
        const createdAt = Temporal.Instant.fromEpochMilliseconds(1_000);
        const entry: ResourceEntry = {
            key: {
                topicId: 'app-inbox.group-state',
                resourceId: 'inactive-command',
                contextId: 'inactive-group'
            },
            resource: JSON.stringify(enqueue),
            typeId: AppInboxType.GROUP_PRESENCE_CONNECT,
            status: EntityStatus.RESERVED,
            audit: {
                date: createdAt.toZonedDateTimeISO('UTC').toPlainTime(),
                createdBy: 'server-1',
                createdTs: createdAt.toZonedDateTimeISO('UTC').toPlainDateTime(),
                expiryTs: Temporal.Instant.fromEpochMilliseconds(604_802_000)
            },
            dequeueAudit: { attempts: 1, startTs: createdAt }
        };
        const context: AppInboxMessageContext<GroupStateInboxDurableResult> = {
            enqueue,
            entry,
            message: newALUntargetedMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'server-1',
                    route: newALRoute(entry.key.topicId, entry.key.contextId, entry.key.resourceId),
                    typeId: entry.typeId,
                    resource: enqueue
                }
            ),
            attemptTelemetry: computeResourceInboxAttempt({
                entry: entry,
                selectedLane: Reservator.NEW,
                selectedAtEpochMs: Number(entry.audit.createdTs.toZonedDateTime('UTC').epochMilliseconds),
                selectedDueAtEpochMs: undefined,
                reservationLeaseMs: 60_000
            }).telemetry,
            encodeResult: (result) => encodeAppInboxResult(result, 'Inactive group presence result')
        };
        const result = await handler.writeQueuedGroupStateMutation(context);
        expect(JSON.stringify(result)).toBe('{"status":"inactive","sessionId":"inactive-session","generationId":"inactive-generation"}');
        expect(actions).toEqual(['completion', 'inactive-transaction']);
    });
});

function createUnusedTransaction(): PSqlSql {
    const transaction: PSqlSql = Object.assign(
        <Result>(
            _stringsOrValues: TemplateStringsArray | readonly PSqlParameter[],
            ..._values: readonly PSqlParameter[]
        ): Promise<Result> =>
            Promise.reject(
                new Error('Inactive presence must not execute SQL through its result callback')
            ),
        {
            begin: <Result>(_run: (sql: PSqlSql) => Promise<Result>): Promise<Result> =>
                Promise.reject(
                    new Error('Inactive presence must not start a nested SQL transaction')
                )
        }
    );
    return transaction;
}

function requireJsonWireObject(
    value: JsonWireValue | undefined,
    label: string
): JsonWireObject {
    if (
        value === null || value === undefined || typeof value !== 'object' ||
        isJsonWireArray(value)
    ) {
        throw new TypeError(`${label} must be an object`);
    }
    return value;
}

function isJsonWireArray(value: JsonWireValue): value is readonly JsonWireValue[] {
    return Array.isArray(value);
}
