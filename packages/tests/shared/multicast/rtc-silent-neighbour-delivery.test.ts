import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALAckAlgo } from '@shared/al-contracts/al-policy.ts';

import {
    createLayoutMesh,
    exchangeInto,
    exchangeOver,
    type LayoutMesh,
    type SessionNextHops
} from './rtc-layout-mesh-fixture.ts';
import { createOriginSnapshot, ORIGIN_ROOM, useFakeClock } from './rtc-origin-overlay-fixture.ts';

/** This page `a` with two open neighbours, `b` and `c`, and `d`, whose channel never opens; `f` is behind `d` alone. */
const TREE: SessionNextHops = { a: ['b', 'c', 'd'], b: ['a', 'e'], c: ['a'], d: ['a', 'f'], e: ['b'], f: ['d'] };
const SESSION_IDS = Object.keys(TREE);
const COPY_BUDGET = 400;
const MESSAGE_NAMES = ['message-0', 'message-1', 'message-2', 'message-3'];
/** Past the end of every message, by its receipt or its deadline. */
const MESSAGES_ENDED_MS = 32_000;

type Receipt = Extract<ALAckAlgo, 'none' | 'hop' | 'subtree' | 'receiver'>;

function createFrame(name: string, ack: Receipt): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: name, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'position.frame.v1',
        resource: { name },
        options: {
            reliability: ack === 'none' ? 'best-effort' : 'at-least-once',
            ack: ack === 'receiver' ? 'all-logical-recipients' : 'none',
            ttlMs: 30_000,
            qos: { durability: { algo: 'volatile' }, ...(ack === 'hop' || ack === 'subtree' ? { ack: { algo: ack } } : {}) }
        }
    });
}

function createRoomWithSilentNeighbour(): LayoutMesh {
    return createLayoutMesh({
        snapshot: createOriginSnapshot(SESSION_IDS, 4),
        initialTree: TREE,
        sessionIds: SESSION_IDS,
        openEdgePeerIds: (sessionId) => TREE[sessionId]!.filter((peerId) => ![sessionId, peerId].every((id) => id === 'a' || id === 'd')),
        openingEdgePeerIds: (sessionId) => sessionId === 'd' ? ['a'] : [],
        copyBudget: COPY_BUDGET
    });
}

/** The page sends the messages half a second apart, and all of them end. */
async function sendMessages(room: LayoutMesh, ack: Receipt): Promise<readonly ALMessage[]> {
    const messages: ALMessage[] = [];
    for (const name of MESSAGE_NAMES) {
        const message = createFrame(name, ack);
        messages.push(message);
        await room.origin.manager.enqueueLegIfAbsent(message, 'hold');
        await exchangeInto(room, { totalMs: 500, stepMs: 50, carried: [] });
    }
    await exchangeOver(room, MESSAGES_ENDED_MS);
    return messages;
}

function readSentNames(room: LayoutMesh, peerId: string): readonly string[] {
    return room.origin.channels[peerId]!.sent.map((message) => message.route.resourceId);
}

describe('a neighbour whose link never opens', () => {
    useFakeClock();

    it.each(['none', 'hop', 'subtree', 'receiver'] as const)(
        'costs only its own share: with receipt "%s" every other neighbour gets each message once, at once',
        async (ack) => {
            const room = createRoomWithSilentNeighbour();
            await sendMessages(room, ack);

            for (const peerId of ['b', 'c']) {
                expect(readSentNames(room, peerId)).toEqual(MESSAGE_NAMES);
            }
            for (const peerId of ['b', 'c', 'e']) {
                expect(room.peers.get(peerId)!.delivered.map((message) => message.route.resourceId)).toEqual(MESSAGE_NAMES);
            }
            expect(readSentNames(room, 'd')).toEqual([]);
        }
    );

    it.each(
        [
            { ack: 'hop', confirmed: ['b', 'c'], unconfirmed: ['d'] },
            { ack: 'subtree', confirmed: ['b', 'c'], unconfirmed: ['d'] },
            { ack: 'receiver', confirmed: ['b', 'c', 'e'], unconfirmed: ['d', 'f'] }
        ] as const
    )('ends a $ack receipt exhausted, naming $confirmed confirmed and $unconfirmed not', async ({ ack, confirmed, unconfirmed }) => {
        const room = createRoomWithSilentNeighbour();
        const messages = await sendMessages(room, ack);

        for (const message of messages) {
            const ends = room.origin.settlements.filter((settled) =>
                settled.msgId === message.id.msgId &&
                (settled.kind === 'receipt-exhausted' || (settled.kind === 'acknowledgement' && settled.complete))
            );
            expect(ends).toEqual([expect.objectContaining({ kind: 'receipt-exhausted', confirmedPeerIds: confirmed, unconfirmedPeerIds: unconfirmed })]);
        }
    });
});
