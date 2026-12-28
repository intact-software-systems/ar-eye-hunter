import { describe, expect, it } from 'vitest';

import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALServerControlMessage } from '@shared/al-contracts/al-control.ts';

import { EDGE_TRIAL_DATA_TYPE_ID } from '../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { EdgeWebSocketTally } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/edge-web-socket-tally.ts';
import { toTestALAckPayload } from '../../../al-control-test-payloads.ts';

describe('the count of a page\'s WebSocket messages', () => {
    it('counts the trial\'s data and what confirms it apart from every other message, an ACK of one included', () => {
        const tally = new EdgeWebSocketTally();
        const own = createMessage('own', EDGE_TRIAL_DATA_TYPE_ID);
        const receiptOfOwn = createReceipt('own');
        const theirs = createMessage('theirs', EDGE_TRIAL_DATA_TYPE_ID);
        const ackOfTheirs = createAck('theirs');
        const roomEvent = createMessage('room-event', 'group-state.event');
        const ackOfRoomEvent = createAck('room-event');
        const clockReading = 'rallar.clock.reply.v1 1 {}';

        tally.countSent(own);
        tally.countReceived(receiptOfOwn);
        tally.countReceived(theirs);
        tally.countSent(ackOfTheirs);
        tally.countReceived(roomEvent);
        tally.countSent(ackOfRoomEvent);
        tally.countReceived(clockReading);

        expect(tally.counts).toEqual({
            sent: {
                data: { frames: 1, bytes: own.length },
                confirmations: { frames: 1, bytes: ackOfTheirs.length },
                other: { frames: 1, bytes: ackOfRoomEvent.length }
            },
            received: {
                data: { frames: 1, bytes: theirs.length },
                confirmations: { frames: 1, bytes: receiptOfOwn.length },
                other: { frames: 2, bytes: roomEvent.length + clockReading.length }
            }
        });
    });
});

function createMessage(msgId: string, typeId: string): string {
    const message = newALUnicastMessage({
        createdAtEpochMs: 1,
        senderId: 'a',
        toPeerId: 'b',
        route: { topicId: 'room.edge.data', resourceId: 'r', contextId: 'trial' },
        typeId,
        resource: { key: 'a-1' }
    });
    return JSON.stringify({ ...message, id: { ...message.id, msgId } });
}

function createAck(ackedMsgId: string): string {
    return JSON.stringify(newALAckControlMessage(
        { v: 4, msgId: `ack-${ackedMsgId}`, senderId: 'b', ts: 1, traceId: 'trace' },
        toTestALAckPayload({ ackedMsgId, fromPeerId: 'b', toPeerId: 'server', carrier: 'ws' })
    ));
}

function createReceipt(msgId: string): string {
    return JSON.stringify(newALServerControlMessage(
        { v: 4, msgId: `receipt-${msgId}`, senderId: 'server', ts: 1, traceId: 'trace' },
        {
            type: 'receipt',
            payload: {
                msgId,
                originPeerId: 'a',
                expectedRecipientPeerIds: ['b'],
                confirmedRecipientPeerIds: ['b'],
                outsideAudienceRecipientPeerIds: [],
                snapshotVersion: 1,
                phase: 'complete',
                observedAtEpochMs: 1
            }
        }
    ));
}
