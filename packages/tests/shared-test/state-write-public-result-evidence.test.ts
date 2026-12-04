import {
    describe,
    expect,
    it
} from 'vitest';

import { deriveApiV1StateWriteEvidence } from '@shared-test/black-box-runner/api-v1-state-write-evidence.ts';
import type { PersistedCommandEvidence } from '@shared-test/black-box-runner/state-write-evidence/api-v1-state-write-receipt-evidence.ts';

import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import { createGroupStateWriteEvidenceFixture } from './group-state-write-evidence-fixtures.ts';

const command = {
    ri_row_id: 1,
    ri_resource_id: 'command-1',
    ri_topic_id: 'app-inbox',
    fk_ext_bank_id: 'scope',
    ri_status: 'COMPLETED',
    ri_attempts: 1,
    start_ts: new Date(1),
    end_ts: new Date(2),
    next_ts: null,
    result_status: 'COMPLETED',
    result_resource: '{}',
    ri_resource: '{}'
};

describe('durable AppInbox public result evidence', () => {
    it('requires the public client response shape without inventing outbox ids', () => {
        const client = {
            ...command,
            ri_resource_id: 'client-command-1',
            ri_resource: JSON.stringify({
                payload: {
                    typeId: 'CLIENT_INSTANCE_UPSERT',
                    resource: '{"requestId":"client-command-1"}'
                }
            }),
            result_resource: JSON.stringify({
                status: 'ok',
                result: {
                    snapshot: {},
                    event: null
                }
            })
        };
        expect(deriveApiV1StateWriteEvidence({
            spec: {
                match: 'scope',
                commandTypes: ['CLIENT_INSTANCE_UPSERT']
            },
            rawRows: [client]
        })).toMatchObject({
            atomicCompletionFailures: 0,
            receiptOutboxIdCount: 0,
            appInbox: [{ durableResultValid: true }]
        });
        expect(deriveApiV1StateWriteEvidence({
            spec: {
                match: 'scope',
                commandTypes: ['CLIENT_INSTANCE_UPSERT']
            },
            rawRows: [{ ...client, result_resource: JSON.stringify({ status: 'ok' }) }]
        }))
            .toMatchObject({ atomicCompletionFailures: 1 });
    });

    it.each([
        ['swapped principal', { principalId: 'principal-2', stateRevision: 4, requestId: 'client-command-1' }],
        ['stale revision', { principalId: 'principal-1', stateRevision: 3, requestId: 'client-command-1' }],
        ['wrong request', { principalId: 'principal-1', stateRevision: 4, requestId: 'other-request' }]
    ])('rejects a %s in a same-shaped client result', (_name, mismatch) => {
        const clientResourceId = 'physical-client-row-1';
        const clientCommandId = 'client-command-1';
        const client = {
            ...command,
            ri_resource_id: clientResourceId,
            ri_resource: JSON.stringify({
                payload: {
                    typeId: 'CLIENT_INSTANCE_UPSERT',
                    resource: JSON.stringify({ requestId: clientCommandId })
                }
            }),
            result_resource: JSON.stringify({
                status: 'ok',
                result: {
                    snapshot: {
                        stateRevision: mismatch.stateRevision,
                        principal: {
                            applicationId: 'app-1',
                            workspaceId: 'workspace-1',
                            principalId: mismatch.principalId
                        }
                    },
                    event: { eventId: 'event-1', requestId: mismatch.requestId, snapshotVersion: 4 }
                }
            })
        };
        const authoritative: readonly PersistedCommandEvidence[] = [{
            appInboxResourceId: clientResourceId,
            appInboxTopicId: 'app-inbox',
            appInboxContextId: 'scope',
            valid: true,
            commandType: 'CLIENT_INSTANCE_UPSERT',
            commandIds: [clientCommandId],
            receipt: {
                appInboxResourceId: clientResourceId,
                commandId: clientCommandId,
                commandHash: `sha256:${'c'.repeat(64)}`,
                outcome: 'applied',
                outboxIds: [],
                identityKind: 'physical-resource-id' as const,
                requestId: clientCommandId,
                aggregateRef: {
                    applicationId: 'app-1',
                    workspaceId: 'workspace-1',
                    principalId: 'principal-1'
                },
                stateRevision: 4,
                snapshotVersion: 4,
                eventId: 'event-1'
            }
        }];
        expect(deriveApiV1StateWriteEvidence({
            spec: { match: 'scope', commandTypes: ['CLIENT_INSTANCE_UPSERT'] },
            rawRows: [client],
            rawOutboxRows: [],
            intermediateMutationIntents: [],
            overdueRecoveryFixture: undefined,
            commandEvidence: authoritative
        })).toMatchObject({ atomicCompletionFailures: 1, statusResultFailures: 1 });
    });

    function deriveCoMemberViewEvidence(receiptOutboxIds: readonly string[], viewRowId: string) {
        const clientResourceId = 'physical-client-row-1';
        const clientCommandId = 'client-command-1';
        const client = {
            ...command,
            ri_resource_id: clientResourceId,
            ri_resource: JSON.stringify({
                payload: {
                    typeId: 'CLIENT_PRINCIPAL_UPSERT',
                    resource: JSON.stringify({ requestId: clientCommandId })
                }
            }),
            result_resource: JSON.stringify({
                status: 'ok',
                result: {
                    snapshot: {
                        stateRevision: 4,
                        principal: { applicationId: 'app-1', workspaceId: 'workspace-1', principalId: 'principal-1' }
                    },
                    event: { eventId: 'event-1', requestId: clientCommandId, snapshotVersion: 4 }
                }
            })
        };
        const authoritative: readonly PersistedCommandEvidence[] = [{
            appInboxResourceId: clientResourceId,
            appInboxTopicId: 'app-inbox',
            appInboxContextId: 'scope',
            valid: true,
            commandType: 'CLIENT_PRINCIPAL_UPSERT',
            commandIds: [clientCommandId],
            receipt: {
                appInboxResourceId: clientResourceId,
                commandId: clientCommandId,
                commandHash: `sha256:${'c'.repeat(64)}`,
                outcome: 'applied',
                outboxIds: receiptOutboxIds,
                identityKind: 'physical-resource-id' as const,
                requestId: clientCommandId,
                aggregateRef: { applicationId: 'app-1', workspaceId: 'workspace-1', principalId: 'principal-1' },
                stateRevision: 4,
                snapshotVersion: 4,
                eventId: 'event-1'
            }
        }];
        const viewRow = {
            ri_resource_id: viewRowId,
            ri_topic_id: 'client-state.co-member-view',
            fk_ext_bank_id: 'principal-context',
            ri_type_id: 'WS_OUTBOX',
            ri_status: 'NEW',
            ri_resource: JSON.stringify({ id: { msgId: 'a'.repeat(64) } })
        };
        return deriveApiV1StateWriteEvidence({
            spec: {
                match: 'scope',
                commandTypes: ['CLIENT_PRINCIPAL_UPSERT'],
                expectedEffectsByCommandType: { CLIENT_PRINCIPAL_UPSERT: ['principal-state:co-member-view'] }
            },
            rawRows: [client],
            rawOutboxRows: [viewRow],
            commandEvidence: authoritative
        });
    }

    it('links a co-member view row, whose id names no command, to the client command whose receipt lists it', () => {
        expect(deriveCoMemberViewEvidence(['co-member-view-row-1'], 'co-member-view-row-1')).toMatchObject({
            atomicCompletionFailures: 0,
            finalEffectFailureCount: 0,
            resourceOutbox: [{
                resourceId: 'co-member-view-row-1',
                outboxId: 'a'.repeat(64),
                commandId: 'client-command-1',
                effectKind: 'principal-state:co-member-view'
            }]
        });
    });

    it('reports the expected co-member view effect missing when no receipt lists the view row', () => {
        expect(deriveCoMemberViewEvidence([], 'co-member-view-row-1')).toMatchObject({
            resourceOutbox: [],
            finalEffectFailureCount: 1,
            finalEffectFailures: ['physical-client-row-1']
        });
    });

    it('fails closed when the receipt lists a row other than the co-member view row', () => {
        expect(deriveCoMemberViewEvidence(['co-member-view-row-2'], 'co-member-view-row-1')).toMatchObject({
            resourceOutbox: [],
            finalEffectFailureCount: 1,
            finalEffectFailures: ['physical-client-row-1']
        });
    });

    it('rejects a swapped group in a same-shaped group result', () => {
        const resourceId = 'physical-group-row-1';
        const logicalId = 'group-command-1';
        const group = {
            ...command,
            ri_resource_id: resourceId,
            ri_resource: JSON.stringify({
                payload: {
                    typeId: 'GROUP_UPDATE',
                    resource: JSON.stringify({ commandId: logicalId })
                }
            }),
            result_resource: JSON.stringify({
                status: 'ok',
                result: {
                    snapshot: {
                        causalRevision: { groupRevision: 8, presenceRevision: 0 },
                        group: {
                            applicationId: 'app-1',
                            workspaceId: 'workspace-1',
                            groupId: 'group-2'
                        }
                    },
                    event: { eventId: 'group-event-1', requestId: logicalId, snapshotVersion: 8 }
                }
            })
        };
        expect(deriveApiV1StateWriteEvidence({
            spec: { match: 'scope', commandTypes: ['GROUP_UPDATE'] },
            rawRows: [group],
            rawOutboxRows: [],
            intermediateMutationIntents: [],
            overdueRecoveryFixture: undefined,
            commandEvidence: [{
                appInboxResourceId: resourceId,
                appInboxTopicId: 'app-inbox',
                appInboxContextId: 'scope',
                valid: true,
                commandType: 'GROUP_UPDATE',
                commandIds: [logicalId],
                receipt: {
                    appInboxResourceId: resourceId,
                    commandId: logicalId,
                    commandHash: `sha256:${'d'.repeat(64)}`,
                    outcome: 'applied',
                    outboxIds: [],
                    identityKind: 'physical-resource-id',
                    requestId: logicalId,
                    aggregateRef: {
                        applicationId: 'app-1',
                        workspaceId: 'workspace-1',
                        groupId: 'group-1'
                    },
                    causalRevision: { groupRevision: 8, presenceRevision: 0 },
                    snapshotVersion: 8,
                    eventId: 'group-event-1'
                }
            }]
        })).toMatchObject({ atomicCompletionFailures: 1, statusResultFailures: 1 });
    });

    it('accepts a group result whose independently convergent presence is newer', () => {
        const resourceId = 'physical-group-row-newer-presence';
        const logicalId = 'group-command-newer-presence';
        const groupRef = {
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            groupId: 'group-1'
        };
        const canonicalSnapshot = createGroupSnapshotFixture({
            ...groupRef,
            sessionIds: ['owner-session', 'member-session']
        });
        const event = {
            ...groupRef,
            eventId: 'group-event-1',
            eventType: 'member-joined',
            snapshotVersion: 8,
            causalRevision: { groupRevision: 8, presenceRevision: 1 },
            occurredAtEpochMs: 1,
            actor: { kind: 'service', serviceId: 'api-v1' },
            reason: null,
            traceId: null,
            requestId: logicalId,
            payload: {}
        };
        const snapshot = {
            ...canonicalSnapshot,
            causalRevision: { groupRevision: 8, presenceRevision: 2 },
            group: {
                ...canonicalSnapshot.group,
                snapshotVersion: 8,
                presenceVersion: 2
            }
        };
        const result = {
            ...command,
            ri_resource_id: resourceId,
            ri_resource: JSON.stringify({
                payload: {
                    typeId: 'GROUP_MEMBER_UPSERT',
                    resource: JSON.stringify({ commandId: logicalId })
                }
            }),
            result_resource: JSON.stringify({
                status: 'ok',
                result: {
                    snapshot,
                    event
                }
            })
        };
        const authoritative = [{
            appInboxResourceId: resourceId,
            appInboxTopicId: 'app-inbox',
            appInboxContextId: 'scope',
            valid: true,
            commandType: 'GROUP_MEMBER_UPSERT',
            commandIds: [logicalId],
            receipt: {
                appInboxResourceId: resourceId,
                commandId: logicalId,
                commandHash: `sha256:${'e'.repeat(64)}`,
                outcome: 'applied',
                outboxIds: [],
                identityKind: 'physical-resource-id' as const,
                requestId: logicalId,
                aggregateRef: groupRef,
                causalRevision: { groupRevision: 8, presenceRevision: 1 },
                snapshotVersion: 8,
                eventId: 'group-event-1'
            }
        }];
        const evidence = (
            candidate = result,
            authority: readonly PersistedCommandEvidence[] = authoritative
        ) => deriveApiV1StateWriteEvidence({
            spec: { match: 'scope', commandTypes: ['GROUP_MEMBER_UPSERT'] },
            rawRows: [candidate],
            rawOutboxRows: [],
            intermediateMutationIntents: [],
            overdueRecoveryFixture: undefined,
            commandEvidence: authority
        });

        expect(evidence()).toMatchObject({
            atomicCompletionFailures: 0,
            statusResultFailures: 0
        });

        for (
            const invalidSnapshot of [
                { ...snapshot, stateRevision: 11 },
                { ...snapshot, causalRevision: { groupRevision: 9, presenceRevision: 2 } },
                {
                    ...snapshot,
                    causalRevision: { groupRevision: 8, presenceRevision: 0 }
                }
            ]
        ) {
            const invalid = {
                ...result,
                result_resource: JSON.stringify({
                    status: 'ok',
                    result: {
                        snapshot: invalidSnapshot,
                        event
                    }
                })
            };
            expect(evidence(invalid)).toMatchObject({
                atomicCompletionFailures: 1,
                statusResultFailures: 1
            });
        }

        const { causalRevision: _causalRevision, ...receiptWithoutCausalRevision } = authoritative[0]!.receipt!;
        for (
            const receipt of [
                receiptWithoutCausalRevision,
                {
                    ...authoritative[0]!.receipt!,
                    causalRevision: { groupRevision: 9, presenceRevision: 1 }
                }
            ]
        ) {
            expect(evidence(result, [{ ...authoritative[0]!, receipt }])).toMatchObject({
                atomicCompletionFailures: 1,
                statusResultFailures: 1
            });
        }

        for (
            const invalidEvent of [
                { ...event, eventId: 'swapped-event' },
                { ...event, requestId: 'swapped-command' }
            ]
        ) {
            const invalid = {
                ...result,
                result_resource: JSON.stringify({
                    status: 'ok',
                    result: {
                        snapshot,
                        event: invalidEvent
                    }
                })
            };
            expect(evidence(invalid)).toMatchObject({
                atomicCompletionFailures: 1,
                statusResultFailures: 1
            });
        }
    });

    it('rejects a truncated authoritative group snapshot', () => {
        const { snapshot, event, evidence } = createGroupStateWriteEvidenceFixture({
            resourceId: 'physical-group-row-contract',
            commandId: 'group-command-contract',
            commandType: 'GROUP_MEMBER_UPSERT',
            commandHash: `sha256:${'f'.repeat(64)}`,
            eventId: 'group-event-contract',
            eventType: 'member-joined'
        });

        expect(evidence(event, {}, {
            causalRevision: snapshot.causalRevision,
            group: snapshot.group
        })).toMatchObject({
            atomicCompletionFailures: 1,
            statusResultFailures: 1
        });
    });

    it('rejects a truncated authoritative group event', () => {
        const { snapshot, event, evidence } = createGroupStateWriteEvidenceFixture({
            resourceId: 'physical-group-row-contract',
            commandId: 'group-command-contract',
            commandType: 'GROUP_MEMBER_UPSERT',
            commandHash: `sha256:${'f'.repeat(64)}`,
            eventId: 'group-event-contract',
            eventType: 'member-joined'
        });

        expect(evidence(
            {
                eventId: event.eventId,
                requestId: event.requestId,
                snapshotVersion: event.snapshotVersion
            },
            {},
            snapshot
        )).toMatchObject({
            atomicCompletionFailures: 1,
            statusResultFailures: 1
        });
    });

    it('accepts a canonical terminal group denial without inventing a receipt', () => {
        const resourceId = 'physical-denied-group-row';
        const denied = {
            ...command,
            ri_resource_id: resourceId,
            ri_status: 'FAILED',
            result_status: 'FAILED',
            ri_resource: JSON.stringify({
                payload: {
                    typeId: 'GROUP_MEMBER_UPSERT',
                    resource: '{"commandId":"denied-group-command"}'
                }
            }),
            result_resource: JSON.stringify({
                type: 'app-inbox-failure',
                code: 'group-capacity-denied',
                status: 409,
                message: 'Group capacity reached',
                issues: null,
                denial: null,
                retry: null
            })
        };
        expect(deriveApiV1StateWriteEvidence({
            spec: { match: 'scope', commandTypes: ['GROUP_MEMBER_UPSERT'] },
            rawRows: [denied],
            rawOutboxRows: [],
            intermediateMutationIntents: [],
            overdueRecoveryFixture: undefined,
            commandEvidence: [{
                appInboxResourceId: resourceId,
                appInboxTopicId: 'app-inbox',
                appInboxContextId: 'scope',
                valid: true,
                commandType: 'GROUP_MEMBER_UPSERT',
                commandIds: ['denied-group-command']
            }]
        })).toMatchObject({
            atomicCompletionFailures: 0,
            failedAppInboxCount: 1,
            statusResultFailures: 0
        });
    });
});
