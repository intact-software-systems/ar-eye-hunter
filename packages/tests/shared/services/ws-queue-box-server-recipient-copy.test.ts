import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toWsQueueBoxServerRecipientCopy } from '@shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-recipient-copy.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const PROOF = { alg: 'ES256', keyId: 'k'.repeat(43), signature: 's'.repeat(86) } as const;

/** Seq 5 on `a`'s track as `a` signed it, with the record of its own sends. */
function signedFrame(): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: newALRoute('room.round.event', ROOM.groupId, 'event-5'),
            groupRef: ROOM,
            typeId: 'round.event.v1',
            resource: { msgId: 'event-5' }
        }
    );
    return {
        ...message,
        ordering: { orderingKey: 'game-1', epoch: 1, seq: 5, priorSeqByRecipient: { c: 1 } },
        proof: PROOF
    };
}

describe('the copy the WS server sends one recipient of a recorded track', () => {
    it('carries only the recipient own entry when its prior is below seq - 1, and no proof', () => {
        const copy = toWsQueueBoxServerRecipientCopy({
            message: signedFrame(),
            recipientPeerId: 'c',
            sentPositions: { b: 4, c: 2, d: 0 }
        });

        expect(copy.right?.ordering).toEqual({ orderingKey: 'game-1', epoch: 1, seq: 5, priorSeqByRecipient: { c: 2 } });
        expect(copy.right?.proof).toBeUndefined();
    });

    it('carries an empty record to a recipient last sent seq - 1', () => {
        const copy = toWsQueueBoxServerRecipientCopy({ message: signedFrame(), recipientPeerId: 'b', sentPositions: { b: 4 } });

        expect(copy.right?.ordering?.priorSeqByRecipient).toEqual({});
        expect(copy.right?.proof).toBeUndefined();
    });

    it('carries an empty record to a recipient the read did not record', () => {
        const copy = toWsQueueBoxServerRecipientCopy({ message: signedFrame(), recipientPeerId: 'd', sentPositions: { b: 4 } });

        expect(copy.right?.ordering?.priorSeqByRecipient).toEqual({});
    });

    it('resends a copy to a recipient already at seq: a retry of an unconfirmed copy is not an exclusion', () => {
        const copy = toWsQueueBoxServerRecipientCopy({ message: signedFrame(), recipientPeerId: 'b', sentPositions: { b: 5 } });

        expect(copy.right?.ordering?.priorSeqByRecipient).toEqual({});
    });

    it('skips a recipient whose position a later row of the track already moved past seq', () => {
        const copy = toWsQueueBoxServerRecipientCopy({ message: signedFrame(), recipientPeerId: 'b', sentPositions: { b: 6 } });

        expect(copy.left).toEqual({ kind: 'below-position' });
    });

    it('sends a copy no dequeue recorded (a live-only hand-over) with neither the origin\'s record nor its proof', () => {
        const copy = toWsQueueBoxServerRecipientCopy({ message: signedFrame(), recipientPeerId: 'c', sentPositions: null });

        expect(copy.right?.ordering).toEqual({ orderingKey: 'game-1', epoch: 1, seq: 5 });
        expect(copy.right?.proof).toBeUndefined();
    });

    it('sends a granted frame its origin marked without the mark its proof signed, which no server copy attests (Q5)', () => {
        const frozen = { mode: 'multicast', groupRef: ROOM, recipientPeerIds: ['b', 'c'], snapshotVersion: 4 } as const;
        const marked: ALMessage = { ...signedFrame(), targets: { ...frozen, granted: true } };

        const copy = toWsQueueBoxServerRecipientCopy({ message: marked, recipientPeerId: 'c', sentPositions: { c: 4 } });

        expect([copy.right?.targets, copy.right?.proof]).toEqual([frozen, undefined]);
    });

    it('sends an untracked copy without its proof and otherwise as it is', () => {
        const { proof: _proof, ...unsigned } = { ...signedFrame(), ordering: undefined };

        const copy = toWsQueueBoxServerRecipientCopy({ message: { ...unsigned, proof: PROOF }, recipientPeerId: 'b', sentPositions: { b: 9 } });

        expect(copy.right).toEqual(unsigned);
    });
});
