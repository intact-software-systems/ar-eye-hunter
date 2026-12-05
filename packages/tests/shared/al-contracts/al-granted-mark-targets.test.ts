import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALMessage, decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };

const UNFROZEN: ALMessage = newALMulticastMessage({
    createdAtEpochMs: Date.now(),
    senderId: 'a',
    route: newALRoute('room.granted-feed', 'room-1', 'feed-1'),
    groupRef: ROOM,
    typeId: 'room.granted-feed.v1',
    resource: { text: 'feed' }
});

const FROZEN: ALMessage = {
    ...UNFROZEN,
    targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: ['b', 'c'], snapshotVersion: 4 }
};

const MARKED: ALMessage = { ...FROZEN, targets: { ...FROZEN.targets!, granted: true } as ALMessage['targets'] };

describe('the granted mark on a frozen room multicast (Q5)', () => {
    it('decodes on a frozen multicast, as the WS server\'s ingress and every store decode the frame', () => {
        expect(decodeALMessage(JSON.stringify(MARKED)).right).toEqual(MARKED);
    });

    it.each<[string, object]>([
        ['an unfrozen multicast', { ...UNFROZEN, targets: { ...UNFROZEN.targets, granted: true } }],
        ['a false mark', { ...FROZEN, targets: { ...FROZEN.targets, granted: false } }],
        ['a string mark', { ...FROZEN, targets: { ...FROZEN.targets, granted: 'true' } }],
        ['a broadcast', { ...UNFROZEN, targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM, granted: true } }]
    ])('refuses the mark on %s as malformed', (_name, message) => {
        expect(decodeALMessageValue(message).left).toMatchObject({ code: 'malformed' });
    });

    it('costs a granted frame 15 bytes of its JSON, and an unmarked frame none', () => {
        expect(JSON.stringify(MARKED).length - JSON.stringify(FROZEN).length).toBe(','.length + '"granted":true'.length);
    });
});
