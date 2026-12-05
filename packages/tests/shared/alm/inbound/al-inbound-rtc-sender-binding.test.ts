import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import {
    createOriginReceiverMulticast,
    createRtcOriginOverlayFixture,
    enqueueAndDrain,
    toOriginFrozenTargets,
    useFakeClock
} from '../../multicast/rtc-origin-overlay-fixture.ts';
import { createChainHop, createRelayChain } from '../../multicast/rtc-relay-chain-test-support.ts';
import type { RtcRelayOverlayFixture } from '../../multicast/rtc-relay-overlay-fixture.ts';

/**
 * Each shape that is no room send, with the topic it rides: a room topic does not make a copy a room send. A room
 * broadcast naming no room never reaches the authorization here, since decoding refuses it first.
 */
const NON_ROOM_SHAPES: ReadonlyArray<readonly [string, string, ALMessage['targets']]> = [
    ['world broadcast', 'chat', { mode: 'broadcast', scope: 'world' }],
    ['all broadcast', 'chat', { mode: 'broadcast', scope: 'all' }],
    ['untargeted message', 'chat', undefined],
    ['untargeted message on a room topic', 'room.chat', undefined],
    ['world broadcast on a room topic', 'room.chat', { mode: 'broadcast', scope: 'world' }]
];

/**
 * Q6 at a browser's RTC receive pipeline: a member cannot hand a receiver a copy that is not a room send under another
 * session's id, so the origin's own room send under that id is the first copy the receiver admits.
 */
describe('the sender of a non-room RTC copy at the receive pipeline (Q6)', () => {
    useFakeClock();

    it.each(NON_ROOM_SHAPES)(
        'refuses a member\'s %s under the origin\'s id, then delivers the origin\'s signed room send once',
        async (_name, topicId, targets) => {
            const chain = await createRelayChain(['a', 'b', 'c'], {});
            const origin = createRtcOriginOverlayFixture({ snapshot: chain.snapshot, nextHopPeerIds: ['b', 'c'], publicationCrypto: chain.keys.a! });
            const c = createChainHop(chain, { selfPeerId: 'c', neighbourPeerIds: ['a', 'b'] });
            const message = { ...createOriginReceiverMulticast(`non-room-${String(targets?.mode)}`), targets: toOriginFrozenTargets(['b', 'c'], 3) };
            expect((await enqueueAndDrain(origin.manager, message)).verdict.kind).toBe('admitted');
            const originCopy = origin.channels.c!.sent[0]!;

            await c.receive(toNonRoomCopy(originCopy, { topicId, targets }, 'forged by b'), 'b');
            await c.receive(originCopy, 'a');

            expect(readAdmissionReasons(c)).toEqual(['unauthorized', 'admitted']);
            expect(c.delivered.map((delivered) => delivered.payload.resource)).toEqual([originCopy.payload.resource]);
        }
    );

    it('admits and delivers an untargeted copy its channel peer sends as its own', async () => {
        const chain = await createRelayChain(['a', 'c'], {});
        const c = createChainHop(chain, { selfPeerId: 'c', neighbourPeerIds: ['a'] });
        const own = toNonRoomCopy(createOriginReceiverMulticast('own-untargeted'), { topicId: 'chat', targets: undefined }, 'from a');

        await c.receive(own, 'a');

        expect(readAdmissionReasons(c)).toEqual(['admitted']);
        expect(c.delivered.map((delivered) => delivered.payload.resource)).toEqual([own.payload.resource]);
    });
});

/** `message` under its own id in a shape that is not a room send, with `text` as its content and no receipt. */
function toNonRoomCopy(
    message: ALMessage,
    { topicId, targets }: Readonly<{ topicId: string; targets: ALMessage['targets']; }>,
    text: string
): ALMessage {
    const { targets: _roomTargets, proof: _proof, qos: _qos, ...rest } = message;
    return {
        ...rest,
        route: { ...message.route, topicId },
        ...(targets === undefined ? {} : { targets }),
        forwarding: { ...message.forwarding, nextHopPeerIds: ['c'] },
        payload: { ...message.payload, resource: JSON.stringify({ text }) },
        delivery: { reliability: 'best-effort', ack: 'none' }
    };
}

function readAdmissionReasons(fixture: RtcRelayOverlayFixture): readonly string[] {
    return fixture.diagnostics.flatMap((event) => event.kind === 'admission-outcome' && event.typeId === 'chat.message.v1' ? [event.reason] : []);
}
