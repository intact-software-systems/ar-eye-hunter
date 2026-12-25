import { describe, expect, it } from 'vitest';

import { newALMulticastMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';

import { toEdgeTrialHop, type ObservedFrame } from '../../../../../tests/playwright/alm/edge-reliable-rtc/closed-link/to-edge-trial-hop.ts';

describe('the hop that a page notes for a frame on one of its links', () => {
    it('runs from the page to its neighbour when sent, and back when received, whoever wrote the message', () => {
        const serialized = toSerialized({ typeId: 'edge.trial.probe.v1', recipientPeerIds: ['z'], resource: { number: 1 } });

        expect(toEdgeTrialHop(toFrame(serialized, 'sent'))).toMatchObject({
            originSessionId: 'origin',
            fromSessionId: 'self',
            toSessionId: 'peer',
            onlyRecipient: 'z',
            key: undefined
        });
        expect(toEdgeTrialHop(toFrame(serialized, 'received'))).toMatchObject({ fromSessionId: 'peer', toSessionId: 'self' });
    });

    it('names no single recipient for a message to several', () => {
        const serialized = toSerialized({ typeId: 'edge.trial.confirmation.v1', recipientPeerIds: ['y', 'z'], resource: {} });

        expect(toEdgeTrialHop(toFrame(serialized, 'sent'))?.onlyRecipient).toBeUndefined();
    });

    it.each([
        { carrier: 'bare', resource: { key: 'p1-2' } },
        { carrier: 'wrapped by the ledger', resource: { payload: { key: 'p1-2' } } }
    ])('reads the key of trial data that is $carrier', ({ resource }) => {
        const serialized = toSerialized({ typeId: 'edge.trial.data.v1', recipientPeerIds: ['y', 'z'], resource });

        expect(toEdgeTrialHop(toFrame(serialized, 'sent'))?.key).toBe('p1-2');
    });

    it('is none for a frame that is not of the trial', () => {
        const serialized = toSerialized({ typeId: 'room.presence.v1', recipientPeerIds: ['z'], resource: {} });

        expect(toEdgeTrialHop(toFrame(serialized, 'sent'))).toBeUndefined();
    });
});

interface TrialMessage {
    readonly typeId: string;
    readonly recipientPeerIds: readonly string[];
    readonly resource: object;
}

function toSerialized({ typeId, recipientPeerIds, resource }: TrialMessage): string {
    const message = newALMulticastMessage({
        createdAtEpochMs: 0,
        senderId: 'origin',
        route: { topicId: 'room.edge', resourceId: 'path', contextId: 'room' },
        groupRef: { applicationId: 'edge-trial', workspaceId: 'default', groupId: 'trial' },
        typeId,
        resource,
        options: { ack: 'none' }
    });
    return JSON.stringify(toALFrozenMulticastMessage(message, { recipientPeerIds, snapshotVersion: 1 }));
}

function toFrame(serialized: string, direction: ObservedFrame['direction']): ObservedFrame {
    return { serialized, direction, atMs: 1, selfSessionId: 'self', peerSessionId: 'peer' };
}
