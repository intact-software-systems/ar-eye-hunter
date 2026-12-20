import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type {
    ALOutboundAdmissionStore,
    ALOutboundCommitBundle
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALStoredOutboundMessage } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import type { ALOutboundStoredSend } from '@shared/alm/outbound/admission/sequencing/read-al-outbound-stored-sends.ts';
import type { ALOutboundStoredMessageEndRead } from '@shared/alm/outbound/message-end/read-al-outbound-message-end.ts';
import { writeALOutboundMessageEnd } from '@shared/alm/outbound/message-end/write-al-outbound-message-end.ts';
import { EntityStatus, toResourceEntryWithKey, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const COPY = roomCopy();
const STORED: ALStoredOutboundMessage = {
    msgId: COPY.id.msgId,
    reference: {
        key: { topicId: 'AL_OUTBOUND_MESSAGE', resourceId: 'scope', contextId: COPY.id.msgId },
        typeId: 'AL_OUTBOUND_MESSAGE',
        scope: 'scope',
        msgId: COPY.id.msgId,
        senderId: 'a',
        identity: COPY.id.msgId,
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
    sendEffectIds: [],
    ended: false
};

describe('the commit of a hand-over\'s end of a recorded RTC row', () => {
    it('stamps who may hold the message on the ended row and ends, under its read, the send no carrier claimed', async () => {
        const toB = send('send-b', EntityStatus.COMPLETED, ['b', 'd'], 1);
        const toC = send('send-c', EntityStatus.NEW, ['c'], 0);

        const committed = await endHandedOver([toB, toC], new Set());

        expect(committed.mutations).toContainEqual({
            kind: 'end-sent-message',
            stored: { ...STORED, sendEffectIds: ['send-b', 'send-c'], mayHoldPeerIds: ['b', 'd'] }
        });
        expect(committed.endedSends.map((ended) => ended.effectId)).toEqual(['send-c']);
    });

    it('stamps nobody for a send this page completed unsent once it handed the message over', async () => {
        const committed = await endHandedOver([send('send-b', EntityStatus.COMPLETED, null, 1)], new Set(['send-b']));

        expect(committed.mutations).toContainEqual({
            kind: 'end-sent-message',
            stored: { ...STORED, sendEffectIds: ['send-b'], mayHoldPeerIds: [] }
        });
        expect(committed.endedSends).toEqual([]);
    });
});

/** The bundle the page's own end of a hand-over commits over the read the fake store answers. */
async function endHandedOver(
    sends: readonly ALOutboundStoredSend[],
    unsentSendIds: ReadonlySet<string>
): Promise<ALOutboundCommitBundle<never>> {
    const bundles: ALOutboundCommitBundle<never>[] = [];
    const read: ALOutboundStoredMessageEndRead = {
        storedMessage: { ...STORED, sendEffectIds: sends.map((row) => row.effectId) },
        clientRecord: undefined,
        messageVersion: undefined,
        pendingAck: undefined,
        firstHopWait: undefined,
        handOverFloor: undefined,
        handOverSends: { canonical: canonicalRow(COPY), sends }
    };
    const store = {
        readMessageEnd: async () => read,
        commitBundle: async (bundle: ALOutboundCommitBundle<never>) => {
            bundles.push(bundle);
            return 'committed' as const;
        }
    } as Pick<ALOutboundAdmissionStore<never>, 'readMessageEnd' | 'commitBundle'>;
    expect(
        await writeALOutboundMessageEnd(store as ALOutboundAdmissionStore<never>, {
            msgId: COPY.id.msgId,
            endedReason: 'handed-over',
            handOverFloorAtMs: undefined,
            sendControls: { readUnsentHandedOverSendIds: () => unsentSendIds }
        })
    ).toEqual({ kind: 'ended' });
    return bundles[0]!;
}

function send(
    effectId: string,
    status: EntityStatus,
    servedRecipientPeerIds: readonly string[] | null,
    attempts: number
): ALOutboundStoredSend {
    const entry = toResourceEntryWithKey(
        { topicId: 'AL_OUTBOUND', resourceId: 'scope', contextId: effectId },
        'AL_OUTBOUND',
        { effectId }
    );
    return { effectId, observed: { ...entry, status, dequeueAudit: { attempts } }, servedRecipientPeerIds };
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
