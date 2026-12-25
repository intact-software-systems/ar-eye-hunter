import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundPendingAckSnapshot } from '@shared/alm/al-runtime-state-snapshots.ts';
import { decodeALOutboundSentMessage, type ALStoredOutboundMessage } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import type { ALOutboundStoredSend } from '@shared/alm/outbound/admission/sequencing/read-al-outbound-stored-sends.ts';
import {
    computeALOutboundHandOverHolders,
    type ALOutboundHandOverHolders
} from '@shared/alm/outbound/message-end/compute-al-outbound-hand-over-holders.ts';
import { EntityStatus, toResourceEntryWithKey, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const COPY = roomCopy();

describe('who may hold a handed-over message, as its end reads the RTC sends and receipt (ruled 2026-12-19)', () => {
    it('stamps every recipient a sent send serves, through the relay hop that serves them', () => {
        const toB = send('send-b', EntityStatus.COMPLETED, ['b', 'd']);
        const toC = send('send-c', EntityStatus.NEW, ['c']);

        expect(holdersOf([toB, toC])).toEqual({ mayHoldPeerIds: ['b', 'd'], endedSends: [toEnded(toC)] });
    });

    it('stamps every recipient an in-flight send serves: its carrier may be putting it on the wire', () => {
        expect(holdersOf([send('send-b', EntityStatus.RESERVED, ['b', 'c', 'd'], 1)]))
            .toEqual({ mayHoldPeerIds: ['b', 'c', 'd'], endedSends: [] });
    });

    it('stamps nobody a send no carrier claimed serves, and ends that send in the stamp\'s commit', () => {
        const toB = send('send-b', EntityStatus.NEW, ['b', 'c', 'd']);

        expect(holdersOf([toB])).toEqual({ mayHoldPeerIds: [], endedSends: [toEnded(toB)] });
    });

    it('stamps nobody a send released only as not ready serves, and stamps a send whose failed attempt counts', () => {
        const refunded = send('send-b', EntityStatus.RETRY, ['b', 'd']);
        const failed = send('send-c', EntityStatus.RETRY, ['c'], 1);

        expect(holdersOf([refunded, failed])).toEqual({ mayHoldPeerIds: ['c'], endedSends: [toEnded(refunded)] });
    });

    it('stamps nobody a send this page completed unsent once the message was handed over, though its row reads sent', () => {
        const completedUnsent = send('send-b', EntityStatus.COMPLETED, ['b', 'c', 'd'], 1);

        expect(holdersOf([completedUnsent], { unsentSendIds: new Set(['send-b']) }))
            .toEqual({ mayHoldPeerIds: [], endedSends: [] });
    });

    it('stamps every recipient a recorded-unsent send serves once another claim took it past this page\'s first attempt', () => {
        const reclaimed = send('send-b', EntityStatus.RESERVED, ['b', 'c'], 2);
        const goneAfterRecord: ALOutboundStoredSend = { effectId: 'send-d', observed: undefined };

        expect(holdersOf([reclaimed], { unsentSendIds: new Set(['send-b']) }))
            .toEqual({ mayHoldPeerIds: ['b', 'c'], endedSends: [] });
        expect(holdersOf([goneAfterRecord], { unsentSendIds: new Set(['send-d']) })?.mayHoldPeerIds)
            .toEqual(['b', 'c', 'd']);
    });

    it('stamps every recorded recipient behind a send that serves them all, and behind a send row gone', () => {
        expect(holdersOf([send('send-all', EntityStatus.COMPLETED, null)])?.mayHoldPeerIds).toEqual(['b', 'c', 'd']);
        expect(holdersOf([send('send-b', EntityStatus.NEW, ['b']), { effectId: 'send-gone', observed: undefined }]))
            .toMatchObject({ mayHoldPeerIds: ['b', 'c', 'd'] });
    });

    it('stamps a recipient that answered the receipt, whatever the sends read', () => {
        const toAll = send('send-b', EntityStatus.NEW, ['b', 'c', 'd']);
        const receipt = receiptOf({
            ackedPeerIds: ['b'],
            outsideAudiencePeerIds: ['c'],
            refusedPeers: [{ peerId: 'd', reason: 'unauthorized' }]
        });

        expect(holdersOf([toAll], { receipt })?.mayHoldPeerIds).toEqual(['b', 'c', 'd']);
    });

    it('stamps only recorded recipients, so the stamp is never longer than the row\'s record', () => {
        const toAll = send('send-b', EntityStatus.COMPLETED, ['b', 'x', 'y']);

        const holders = holdersOf([toAll], { receipt: receiptOf({ ackedPeerIds: ['z'] }) });

        expect(holders?.mayHoldPeerIds).toEqual(['b']);
        const { ended: _ended, ...row } = storedRow([toAll]);
        expect(() => decodeALOutboundSentMessage({ ...row, mayHoldPeerIds: ['b', 'x'] }, COPY.id.msgId))
            .toThrow('name a recipient the row does not record');
        expect(decodeALOutboundSentMessage({ ...row, mayHoldPeerIds: ['b'] }, COPY.id.msgId))
            .toMatchObject({ mayHoldPeerIds: ['b'] });
    });

    it('stamps nothing on a row that records no recipients, or whose canonical row is gone', () => {
        const sends = [send('send-b', EntityStatus.NEW, ['b'])];

        expect(computeALOutboundHandOverHolders({
            stored: { ...storedRow(sends), sentPositions: null },
            sends: { canonical: canonicalRow(COPY), sends },
            unsentSendIds: new Set(),
            receipt: undefined
        })).toBeUndefined();
        expect(computeALOutboundHandOverHolders({
            stored: storedRow(sends),
            sends: { canonical: undefined, sends: [] },
            unsentSendIds: new Set(),
            receipt: undefined
        })).toBeUndefined();
    });
});

function holdersOf(
    sends: readonly ALOutboundStoredSend[],
    options: { readonly unsentSendIds?: ReadonlySet<string>; readonly receipt?: ALOutboundPendingAckSnapshot; } = {}
): ALOutboundHandOverHolders | undefined {
    return computeALOutboundHandOverHolders({
        stored: storedRow(sends),
        sends: { canonical: canonicalRow(COPY), sends },
        unsentSendIds: options.unsentSendIds ?? new Set(),
        receipt: options.receipt
    });
}

/** The RTC row of handed-over 2, which recorded b, c and d at 1. */
function storedRow(sends: readonly ALOutboundStoredSend[]): ALStoredOutboundMessage {
    const msgId = COPY.id.msgId;
    return {
        msgId,
        reference: {
            key: { topicId: 'AL_OUTBOUND_MESSAGE', resourceId: 'scope', contextId: msgId },
            typeId: 'AL_OUTBOUND_MESSAGE',
            scope: 'scope',
            msgId,
            senderId: 'a',
            identity: msgId,
            expiresAtMs: 60_000
        },
        supersedenceKey: undefined,
        unicastPeerId: null,
        orderingTrackKey: 'track',
        orderingSeq: 2,
        sentPositions: { b: 1, c: 1, d: 1 },
        policy: {
            persist: true,
            ackTracking: null,
            retryTracking: null,
            repairTracking: null,
            supersedenceTracking: null,
            fallbackCarrier: 'ws'
        },
        creationExpiry: 'creation-expiry',
        sendEffectIds: sends.map((row) => row.effectId),
        ended: false
    };
}

function send(
    effectId: string,
    status: EntityStatus,
    servedRecipientPeerIds: readonly string[] | null,
    attempts = 0
): ALOutboundStoredSend {
    const entry = toResourceEntryWithKey(
        { topicId: 'AL_OUTBOUND', resourceId: 'scope', contextId: effectId },
        'AL_OUTBOUND',
        { effectId }
    );
    return { effectId, observed: { ...entry, status, dequeueAudit: { attempts } }, servedRecipientPeerIds };
}

/** An unclaimed send as the stamp's commit ends it: named by the handed-over copy. */
function toEnded(sent: ALOutboundStoredSend): ALOutboundHandOverHolders['endedSends'][number] {
    return { effectId: sent.effectId, observed: sent.observed!, msgId: COPY.id.msgId, traceId: COPY.id.traceId };
}

function receiptOf(answers: Partial<ALOutboundPendingAckSnapshot>): ALOutboundPendingAckSnapshot {
    return {
        msgId: COPY.id.msgId,
        mode: 'receiver',
        expectedPeerIds: ['b', 'c', 'd'],
        ackedPeerIds: [],
        outsideAudiencePeerIds: [],
        refusedPeers: [],
        timeoutMs: 1_000,
        maxAttempts: 3,
        attempts: 1,
        deadlineAtMs: 2_000,
        firstAttempt: null,
        ...answers
    };
}

function canonicalRow(copy: ALMessage): ResourceEntry {
    const entry = toResourceEntryWithKey(
        { topicId: 'AL_OUTBOUND_MESSAGE', resourceId: 'scope', contextId: copy.id.msgId },
        'AL_OUTBOUND_MESSAGE',
        copy
    );
    return { ...entry, status: EntityStatus.COMPLETED };
}

function roomCopy(): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: 1_000,
        senderId: 'a',
        route: newALRoute('room.chat', ROOM.groupId, 'chat'),
        groupRef: ROOM,
        typeId: 'chat.message.v1',
        resource: { seq: 2 }
    });
    return { ...message, ordering: { orderingKey: 'chat', epoch: 0, seq: 2, priorSeqByRecipient: { b: 1, c: 1, d: 1 } } };
}
