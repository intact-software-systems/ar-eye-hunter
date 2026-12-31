import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { RallarServerWsTopicDeclarations } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsFastRefusal } from '@shared/api/ws-topic-policy/resolve-rallar-server-ws-fast-refusal.ts';

import { NO_DECLARATIONS, SERVER_PEER_ID } from './ws-topic-policy-messages.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };

const DECLARATIONS: RallarServerWsTopicDeclarations = {
    ...NO_DECLARATIONS,
    topics: [
        { topicId: 'app.input', participation: 'members', scope: 'room', allowsFast: true },
        { topicId: 'app.chat', participation: 'members', scope: 'room' }
    ]
};

function createFastMessage(topicId = 'app.input'): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: 1_000,
        senderId: 'sender',
        route: newALRoute(topicId, ROOM.groupId, 'resource-1'),
        groupRef: ROOM,
        typeId: 'input.v1',
        resource: { button: 'jump' },
        options: { reliability: 'fast', ttlMs: 1_000 }
    });
}

const refuse = (message: ALMessage): string | undefined => resolveRallarServerWsFastRefusal(DECLARATIONS, message, SERVER_PEER_ID);

describe('resolveRallarServerWsFastRefusal', () => {
    it('lets a fast message pass on a topic that allows it: to the room, or to one member of it', () => {
        const message = createFastMessage();

        expect(decodeALMessageValue(JSON.parse(JSON.stringify(message))).right).toBeDefined();
        expect(refuse(message)).toBeUndefined();
        expect(refuse({ ...message, targets: { mode: 'unicast', toPeerId: 'receiver', groupRef: ROOM } })).toBeUndefined();
    });

    it('says nothing of a message that is not fast', () => {
        expect(refuse({ ...createFastMessage('app.chat'), delivery: { reliability: 'best-effort', ack: 'none' } })).toBeUndefined();
    });

    it.each(['app.chat', 'app.undeclared'])('refuses it on %s, whose declaration does not allow it', (topicId) => {
        expect(refuse(createFastMessage(topicId))).toMatch(/does not allow/);
    });

    it.each<[string, Partial<ALMessage>, RegExp]>([
        ['names no room', { targets: { mode: 'broadcast', scope: 'world' } }, /names no room/],
        ['is addressed to the server', { targets: { mode: 'unicast', toPeerId: SERVER_PEER_ID, groupRef: ROOM } }, /server/],
        ['asks for a receipt', { delivery: { reliability: 'fast', ack: 'receiver' } }, /ack/],
        ['asks for one owner', { delivery: { reliability: 'fast', ack: 'none', ownership: 'exclusive' } }, /ownership/],
        ['asks for an order', { ordering: { orderingKey: 'moves', seq: 1 } }, /ordering/],
        ['carries a proof', { proof: { alg: 'ES256', keyId: 'key', signature: 'signature' } }, /proof/],
        ['asks for storage', { qos: { durability: { algo: 'local-outbox' } } }, /durability/],
        ['asks for a second delivery', { qos: { delivery: { algo: 'at-least-once' } } }, /delivery/],
        ['asks for a retry', { qos: { retry: { algo: 'exp-backoff' } } }, /retry/],
        ['asks for a repair', { qos: { repair: { algo: 'retransmit' } } }, /repair/],
        ['asks for a receipt in its qos', { qos: { ack: { algo: 'receiver' } } }, /ack/],
        ['asks for the latest only', { qos: { supersedence: { algo: 'latest-wins' } } }, /supersedence/],
        ['asks for some of the room', { qos: { fanout: { algo: 'random-k', opts: { limit: 2 } } } }, /fanout/],
        ['asks to wait under congestion', { qos: { congestion: { algo: 'defer' } } }, /congestion/]
    ])('refuses one that %s, and names what it asks for', (_, change, reason) => {
        expect(refuse({ ...createFastMessage(), ...change })).toMatch(reason);
    });

    it('lets settings pass that ask for nothing the fast path does not do', () => {
        expect(refuse({
            ...createFastMessage(),
            qos: {
                delivery: { algo: 'best-effort' },
                durability: { algo: 'volatile' },
                ack: { algo: 'none' },
                retry: { algo: 'none' },
                repair: { algo: 'none' },
                supersedence: { algo: 'none' },
                dedup: { algo: 'msg-id' },
                expiry: { algo: 'fresh-until', opts: { maxStalenessMs: 500 } }
            }
        })).toBeUndefined();
    });
});
