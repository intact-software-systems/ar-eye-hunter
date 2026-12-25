import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it } from 'vitest';

import type { AppInboxEnqueue } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import {
    createAppInboxResourceEntry,
    createDefaultAppInboxQueueMessage
} from '@shared-server/rallar-system/app-inbox/app-inbox-queue-entry.ts';
import { CLIENT_STATE_APP_INBOX_TOPIC } from '@shared-server/rallar-system/app-inbox/app-inbox-topics.ts';
import {
    toAuthorisedWsClientConnectAbandonEnqueue,
    toAuthorisedWsClientConnectEnqueue,
    toAuthorisedWsClientConnection,
    toAuthorisedWsClientDisconnectEnqueue,
    type ToAuthorisedWsClientConnectEnqueueInput
} from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import { parseApiV1StateWriteEvidenceRow } from '@shared-test/black-box-runner/state-write-evidence/api-v1-state-write-evidence-derivation.ts';
import {
    readPersistedCommandEvidence,
    type PersistedCommandEvidence
} from '@shared-test/black-box-runner/state-write-evidence/api-v1-state-write-receipt-evidence.ts';

const NOW_EPOCH_MS = 1_800_000_000_000;
const CONNECT: ToAuthorisedWsClientConnectEnqueueInput = {
    authSession: {
        clientId: 'alice',
        username: 'alice',
        sessionId: 'alice-session',
        accessToken: 'secret',
        issuedAtEpochMs: NOW_EPOCH_MS - 1_000,
        expiresAtEpochMs: NOW_EPOCH_MS + 60_000
    },
    generationId: 'generation-1',
    ticketDigest: 'ticket-digest',
    ticketIssuedAtEpochMs: NOW_EPOCH_MS - 10,
    holderId: '00000000-0000-4000-8000-0000000000a1',
    traceId: 'trace-authorised-ws-evidence',
    input: { applicationId: 'app-1', workspaceId: 'workspace-1', connectedAtEpochMs: NOW_EPOCH_MS }
};
const DISCONNECT = { connection: toAuthorisedWsClientConnection(CONNECT), disconnectedAtEpochMs: NOW_EPOCH_MS, reason: 'socket-closed' };
const COMMANDS: Readonly<Record<'connect' | 'disconnect' | 'abandon', AppInboxEnqueue>> = {
    connect: toAuthorisedWsClientConnectEnqueue(CONNECT),
    disconnect: toAuthorisedWsClientDisconnectEnqueue(DISCONNECT),
    abandon: toAuthorisedWsClientConnectAbandonEnqueue({
        ...DISCONNECT,
        ticketDigest: CONNECT.ticketDigest,
        ticketIssuedAtEpochMs: CONNECT.ticketIssuedAtEpochMs
    })
};
const CONNECT_ID = 'authorised-ws:connect:alice-session:generation-1';
const DISCONNECT_ID = 'authorised-ws:disconnect:alice-session:generation-1';
const ENDED = { sessionId: 'alice-session', generationId: 'generation-1' };

describe('authorised WebSocket write evidence', () => {
    it.each(
        [
            ['connect', CONNECT_ID, 'inactive'],
            ['connect', CONNECT_ID, 'ticket-rejected'],
            ['disconnect', DISCONNECT_ID, 'inactive'],
            ['abandon', DISCONNECT_ID, 'inactive']
        ] as const
    )('names the queued %s %s and accepts its %s result, which has no receipt', async (command, commandId, status) => {
        const row = toCompletedRow(COMMANDS[command], { status, ...ENDED });
        const evidence = await readPersistedCommandEvidence(async () => [] as never, row);

        expect(evidence.failure).toBeUndefined();
        expect(evidence).toMatchObject({ valid: true, commandIds: [commandId] });
        expect(parseApiV1StateWriteEvidenceRow(row, evidence)).toMatchObject({ durableResultValid: true });
    });

    it.each(
        [
            ['connect', CONNECT_ID],
            ['disconnect', DISCONNECT_ID],
            ['abandon', DISCONNECT_ID]
        ] as const
    )('accepts the ok result of a %s with the receipt it wrote, and not without one', async (command, commandId) => {
        const row = toCompletedRow(COMMANDS[command], {
            status: 'ok',
            result: {
                snapshot: {
                    stateRevision: 4,
                    principal: { applicationId: 'app-1', workspaceId: 'workspace-1', principalId: 'alice' }
                },
                event: { eventId: 'event-1', requestId: commandId, snapshotVersion: 4 }
            }
        });
        const withoutReceipt = await readPersistedCommandEvidence(async () => [] as never, row);
        const evidence: PersistedCommandEvidence = { ...withoutReceipt, receipt: toReceipt(row.ri_resource_id, commandId) };

        expect(parseApiV1StateWriteEvidenceRow(row, evidence)).toMatchObject({ durableResultValid: true, receipt: { commandId } });
        expect(parseApiV1StateWriteEvidenceRow(row, withoutReceipt)).toMatchObject({
            durableResultValid: false,
            durableResultFailure: 'missing-authoritative-client-receipt'
        });
    });
});

function toCompletedRow(command: AppInboxEnqueue, result: object) {
    const entry = createAppInboxResourceEntry(
        {
            ...command,
            topicId: CLIENT_STATE_APP_INBOX_TOPIC,
            traceId: CONNECT.traceId
        },
        'evidence-service',
        {
            creationNow: () => Temporal.Instant.fromEpochMilliseconds(NOW_EPOCH_MS),
            createMessage: createDefaultAppInboxQueueMessage
        }
    );
    return {
        ri_row_id: 1,
        ri_resource_id: entry.key.resourceId,
        ri_topic_id: entry.key.topicId,
        fk_ext_bank_id: entry.key.contextId,
        ri_status: 'COMPLETED',
        ri_attempts: 1,
        start_ts: new Date(1),
        end_ts: new Date(2),
        next_ts: null,
        ri_resource: entry.resource,
        result_status: 'COMPLETED',
        result_resource: JSON.stringify(result)
    };
}

function toReceipt(appInboxResourceId: string, commandId: string): PersistedCommandEvidence['receipt'] {
    return {
        appInboxResourceId,
        commandId,
        commandHash: `sha256:${'c'.repeat(64)}`,
        outcome: 'applied',
        outboxIds: [],
        identityKind: 'physical-resource-id',
        requestId: commandId,
        aggregateRef: { applicationId: 'app-1', workspaceId: 'workspace-1', principalId: 'alice' },
        stateRevision: 4,
        snapshotVersion: 4,
        eventId: 'event-1'
    };
}
