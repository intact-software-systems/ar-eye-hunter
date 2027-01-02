import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    AL_EDGE_CONFIRMATION_TYPE_ID,
    AL_EDGE_COPY_TYPE_ID,
    isALEdgeConfirmation,
    isALEdgeCopy
} from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';

import { newALMessageId } from '@shared/al-contracts/message-id/al-message-id.ts';
import { decodeEdgeStatements } from '@shared/alm/edge-delivery/edge-delivery-frames.ts';
import { EDGE_DELIVERY_DEFAULT_POLICY, type EdgeDeliveryPolicy } from '@shared/alm/edge-delivery/edge-delivery-policy.ts';

import { advanceSettlingWebCrypto } from '../../advance-until.ts';
import { createOriginSnapshot, toOriginSnapshotAfterLeave } from '../../multicast/rtc-origin-overlay-fixture.ts';
import { createRoomSend, EdgeRoom, fillLane, interruptLane, type EdgeRoomFrame } from './edge-delivery-room-fixture.ts';

/** `a` reaches `d` and `e` over the relay `b` alone. */
const TREE = { a: ['b', 'c'], b: ['a', 'd', 'e'], c: ['a'], d: ['b'], e: ['b'] };

/** The sender's own timer comes too late to be what repairs a loss. */
const LATE_RESEND_POLICY: EdgeDeliveryPolicy = {
    ...EDGE_DELIVERY_DEFAULT_POLICY,
    sender: { ...EDGE_DELIVERY_DEFAULT_POLICY.sender, resendWait: { initialMs: 5_000, minMs: 5_000, maxMs: 5_000 } }
};

const SENT_AT_MS = Date.parse('2026-01-01T00:00:00Z');

function isCopy({ message }: EdgeRoomFrame): boolean {
    return isALEdgeCopy(message);
}

function isConfirmation({ message }: EdgeRoomFrame): boolean {
    return isALEdgeConfirmation(message);
}

describe('a receipted room send over RTC whose two ends own the delivery', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(SENT_AT_MS);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('reaches everybody once as the message its sender gave, and the sender hears from each', async () => {
        const room = new EdgeRoom({ layout: TREE });
        const message = createRoomSend('a', 'hello');

        const admitted = await room.page('a').enqueue(message, 'hand-over');
        await room.run(200);

        expect(admitted.verdict.kind).toBe('admitted');
        expect(admitted.trackedReceiptAlgo).toBe('receiver');
        for (const sessionId of ['b', 'c', 'd', 'e']) {
            expect(room.page(sessionId).delivered).toMatchObject([{
                id: { msgId: message.id.msgId, senderId: 'a', traceId: message.id.traceId, ts: message.id.ts },
                route: message.route,
                delivery: { reliability: 'at-least-once', ack: 'all-logical-recipients' },
                payload: { typeId: 'chat.v1', resource: message.payload.resource }
            }]);
        }
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({
            kind: 'acknowledgement',
            mode: 'receiver',
            complete: true,
            confirmedRecipientPeerIds: ['b', 'c', 'd', 'e'],
            unconfirmedRecipientPeerIds: []
        });
    });

    it('leaves no receipt row and no receipt frame at the relay', async () => {
        const room = new EdgeRoom({ layout: TREE });
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.run(200);

        const typeIds = new Set(room.carried.map((frame) => frame.message.payload.typeId));
        expect(typeIds).toEqual(new Set([AL_EDGE_COPY_TYPE_ID, AL_EDGE_CONFIRMATION_TYPE_ID]));
        const copy = room.carried.find((frame) => isCopy(frame) && frame.toPeerId === 'b')!.message;
        expect(await room.page('b').readPendingAck({ msgId: copy.id.msgId, senderId: 'a', fromPeerId: 'd' } as never))
            .toBeUndefined();
    });

    it('brings the confirmations of those behind one relay in one frame, and the sender counts each', async () => {
        const room = new EdgeRoom({ layout: { a: ['b'], b: ['a', 'c', 'd', 'e', 'f'], c: ['b'], d: ['b'], e: ['b'], f: ['b'] } });
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.run(300);

        const toSender = room.carried.filter(({ toPeerId }) => toPeerId === 'a');
        expect(toSender.map((frame) => frame.message.id.senderId).toSorted()).toEqual(['b', 'c', 'd', 'e', 'f']);
        expect(room.linkFrameCount, 'fewer frames than messages in them').toBeLessThan(room.carried.length);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true });
    });

    it('goes again to the one player who missed it, before anybody else gets a second copy', async () => {
        const room = new EdgeRoom({ layout: TREE });
        let lost = 0;
        room.loses = (frame) => isCopy(frame) && frame.toPeerId === 'd' && (lost += 1) === 1;
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);

        await room.run(500);
        expect(room.deliveredIds('d')).toEqual([]);
        await room.run(500);

        expect(room.deliveredIds('d')).toEqual([message.id.msgId]);
        expect(room.countCopiesTo('c')).toBe(1);
        expect(room.countCopiesTo('e')).toBe(1);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true });
    });

    it('repairs a copy that was lost past two relays, where today\'s resend stops at the first (D1215)', async () => {
        const room = new EdgeRoom({ layout: { a: ['b'], b: ['a', 'c'], c: ['b', 'd'], d: ['c'] } });
        let lost = 0;
        room.loses = (frame) => isCopy(frame) && frame.toPeerId === 'd' && (lost += 1) === 1;
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.run(2_000, 50);

        expect(room.deliveredIds('d')).toEqual([message.id.msgId]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true });
    });

    it.each([
        ['this way, 20 messages once', undefined, 20],
        ['today\'s way, 20 messages all twice', [], 40]
    ])('sends over a slow network that loses nothing, %s', async (_name, sendingSessionIds, frameCount) => {
        const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] }, sendingSessionIds });
        room.linkDelayMs = 700;
        const messages = Array.from({ length: 20 }, (_, index) => createRoomSend('a', `message ${index}`));
        for (const message of messages) {
            await room.page('a').enqueue(message);
            await room.run(1_000, 500);
        }
        await room.run(6_000, 500);

        expect(messages.map((message) => room.isConfirmedBy('a', message, 'b'))).toEqual(messages.map(() => true));
        expect(room.carried.filter(({ toPeerId }) => toPeerId === 'b')).toHaveLength(frameCount);
    });

    it('asks for a lost message as soon as the next one shows the gap, long before the sender\'s timer', async () => {
        const room = new EdgeRoom({ layout: TREE, policy: LATE_RESEND_POLICY });
        const [first, second, third] = ['first', 'second', 'third'].map((text) => createRoomSend('a', text));
        await room.page('a').enqueue(first!);
        await room.run(25);
        room.loses = (frame) => isCopy(frame) && frame.toPeerId === 'd';
        await room.page('a').enqueue(second!);
        await room.run(25);
        room.loses = () => false;
        await room.page('a').enqueue(third!);
        await room.run(2_000);

        expect(room.deliveredIds('d')).toEqual([first!.id.msgId, third!.id.msgId, second!.id.msgId]);
    });

    it('hands on every copy as the same message when only the confirmation was lost', async () => {
        const room = new EdgeRoom({ layout: TREE });
        let lost = 0;
        room.loses = ({ fromPeerId, message }) => fromPeerId === 'd' && message.payload.typeId === AL_EDGE_CONFIRMATION_TYPE_ID && (lost += 1) === 1;
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);

        await room.run(2_500);

        expect(room.countCopiesTo('d')).toBe(2);
        // The application's own gate drops the second by its id, as it does a copy over the other carrier.
        expect(room.deliveredIds('d')).toEqual([message.id.msgId, message.id.msgId]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true });
    });

    describe.each([
        ['this way', undefined],
        ['today\'s way', []]
    ])('at a receiver, over %s', (_name, sendingSessionIds) => {
        it('comes again to a listener that failed', async () => {
            const room = new EdgeRoom({ layout: TREE, sendingSessionIds });
            const heardIds: string[] = [];
            room.page('d').listen(async ({ id }) => {
                heardIds.push(id.msgId);
                if (heardIds.length === 1) {
                    throw new Error('The listener is not ready.');
                }
            });
            const message = createRoomSend('a', 'hello');
            await room.page('a').enqueue(message);
            await room.run(3_000, 100);

            expect(heardIds).toEqual([message.id.msgId, message.id.msgId]);
        });

        it('waits for a listener that comes after it', async () => {
            const room = new EdgeRoom({ layout: TREE, sendingSessionIds });
            room.page('d').listen(undefined);
            const message = createRoomSend('a', 'hello');
            await room.page('a').enqueue(message);
            await room.run(300);

            const heardIds: string[] = [];
            room.page('d').listen(async ({ id }) => void heardIds.push(id.msgId));
            await room.run(3_000, 100);

            expect(heardIds).toEqual([message.id.msgId]);
        });
    });

    it('counts no confirmation that its author did not sign as it is', async () => {
        const room = new EdgeRoom({ layout: TREE });
        room.loses = (frame) => isConfirmation(frame) && frame.toPeerId === 'a';
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.run(200);
        const genuine = room.carried.find((frame) => isConfirmation(frame) && frame.toPeerId === 'a' && frame.message.id.senderId === 'b')!.message;
        const toForgedId = (senderId: string) => ({ ...genuine.id, senderId, msgId: newALMessageId(senderId) });
        const { proof: _proof, ...unsigned } = genuine;

        for (
            const forged of [
                { ...genuine, id: toForgedId('d') },
                { ...unsigned, id: toForgedId('b') },
                { ...genuine, id: toForgedId('b'), payload: { ...genuine.payload, resource: `${genuine.payload.resource} ` } }
            ]
        ) {
            await room.page('a').receive(forged, 'b');
        }
        expect(room.readReceipts('a', message)).toEqual([]);

        await room.page('a').receive(genuine, 'b');
        expect(room.readReceipts('a', message)).toMatchObject([{ confirmedRecipientPeerIds: ['b'] }]);
    });

    it('records a joined frame that no page makes as it records any other malformed frame', async () => {
        const room = new EdgeRoom({ layout: TREE });

        await room.page('a').receiveFrame(JSON.stringify({ type: 'edge-confirmations', first: {}, others: [] }), 'b');

        expect(room.page('a').diagnostics).toMatchObject([
            { kind: 'undecoded-rejection', carrier: 'rtc', fromPeerId: 'b', rejection: 'malformed' }
        ]);
    });

    describe('past a link that is open and loses everything', () => {
        /** `d` has two ways to `a` and takes the one over `b`; `e` and `f` keep the room larger than twice one recipient. */
        const TWO_WAYS = { a: ['b', 'c', 'e', 'f'], b: ['a', 'd'], c: ['a', 'd'], d: ['b', 'c'], e: ['a'], f: ['a'] };
        const isBetween = (fromPeerId: string, toPeerId: string) => (frame: EdgeRoomFrame) => frame.fromPeerId === fromPeerId && frame.toPeerId === toPeerId;

        it.each([
            ['on the way of the confirmation', isBetween('d', 'b')],
            ['on the way of the copy', (frame: EdgeRoomFrame) => isBetween('b', 'd')(frame) || (isBetween('c', 'd')(frame) && Date.now() < SENT_AT_MS + 400)],
            ['both ways', (frame: EdgeRoomFrame) => isBetween('b', 'd')(frame) || isBetween('d', 'b')(frame)]
        ])('confirms in time the first message of a page, with its second resend, when it is %s', async (_name, loses) => {
            const room = new EdgeRoom({ layout: TWO_WAYS });
            room.loses = loses;
            const message = createRoomSend('a', 'hello');
            await room.page('a').enqueue(message);
            await room.run(6_500);

            expect(room.deliveredIds('d')).toContain(message.id.msgId);
            expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true });
        });

        it('takes one way for the first resend and for the confirmations before the second, every way for that, and two ways for its answer', async () => {
            const room = new EdgeRoom({ layout: TWO_WAYS });
            await room.page('a').enqueue(createRoomSend('a', 'measured'));
            await room.run(200);
            room.loses = ({ message }) => isALEdgeConfirmation(message) && message.id.senderId === 'd';
            await room.page('a').enqueue(createRoomSend('a', 'hello'));
            const readWays = async (ms: number) => {
                const before = room.carried.length;
                await room.run(ms);
                const carried = room.carried.slice(before);
                return {
                    copies: carried.filter((frame) => isCopy(frame) && frame.toPeerId === 'd').map(({ fromPeerId }) => fromPeerId).toSorted(),
                    confirmations: carried.filter((frame) => isConfirmation(frame) && frame.fromPeerId === 'd').map(({ toPeerId }) => toPeerId).toSorted()
                };
            };

            expect(await readWays(400)).toEqual({ copies: ['b', 'c'], confirmations: ['b'] });
            expect(await readWays(700), 'the first resend').toEqual({ copies: ['b'], confirmations: ['b'] });
            expect(await readWays(2_000), 'the second resend').toEqual({ copies: ['b', 'c'], confirmations: ['b', 'c'] });
            expect(await readWays(1_700), 'a later one').toEqual({ copies: ['b'], confirmations: ['b'] });
        });
    });

    it('confirms what goes again in few frames, as what came first', async () => {
        const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] } });
        room.loses = () => true;
        for (let index = 0; index < 20; index += 1) {
            await room.page('a').enqueue(createRoomSend('a', `message ${index}`));
        }
        await room.run(100);
        room.loses = () => false;
        await room.run(2_500);

        expect(room.deliveredIds('b')).toHaveLength(20);
        expect(room.carried.filter(isConfirmation).length).toBeLessThan(6);
    });

    describe('from a page that is about to go while it holds confirmations', () => {
        /** `b` has two links and `c` one. */
        const TWO_AND_ONE = { a: ['b', 'c'], b: ['a', 'd'], c: ['a'], d: ['b'] };

        function toHoldPolicy(confirmationHoldMs: number): EdgeDeliveryPolicy {
            return {
                ...EDGE_DELIVERY_DEFAULT_POLICY,
                sender: { ...EDGE_DELIVERY_DEFAULT_POLICY.sender, confirmationHoldMs },
                receiver: { ...EDGE_DELIVERY_DEFAULT_POLICY.receiver, confirmationHoldMs }
            };
        }

        it('hears at once of every message the page has, also of those of a burst, and of what it passes on', async () => {
            const room = new EdgeRoom({ layout: TREE, policy: toHoldPolicy(5_000) });
            const first = createRoomSend('a', 'one');
            const second = createRoomSend('a', 'two');
            await room.page('a').enqueue(first, 'hand-over');
            await room.run(50);
            await room.page('a').enqueue(second, 'hand-over');
            await room.run(50);
            expect(room.readReceipts('a', second)).toEqual([]);

            for (const leaver of ['d', 'e', 'b', 'c']) {
                room.page(leaver).flushConfirmations();
                await room.exchange();
            }

            for (const message of [first, second]) {
                expect(room.readReceipts('a', message).at(-1)).toMatchObject({ kind: 'acknowledgement', complete: true });
            }
        });

        it.each(
            [
                ['one link', 'c', 25],
                ['one link', 'c', 2_000],
                ['two links', 'b', 25],
                ['two links', 'b', 2_000]
            ] as const
        )('hears of every message from a page with %s (%s) whose connection ends within a hold of %i ms', async (_links, leaver, confirmationHoldMs) => {
            const room = new EdgeRoom({ layout: TWO_AND_ONE, policy: toHoldPolicy(confirmationHoldMs) });
            const [first, second] = [createRoomSend('a', 'one'), createRoomSend('a', 'two')];
            await room.page('a').enqueue(first);
            await room.page('a').enqueue(second);
            await room.carry('a', leaver);
            expect(room.deliveredIds(leaver)).toEqual([first.id.msgId, second.id.msgId]);

            await room.end(leaver);

            expect([first, second].map((message) => room.isConfirmedBy('a', message, leaver))).toEqual([true, true]);
        });

        it('hears of a message from a page with two links whose connection ends before the next mark of the join', async () => {
            const room = new EdgeRoom({ layout: TWO_AND_ONE });
            const message = createRoomSend('a', 'hello');
            await room.page('a').enqueue(message);
            await room.carry('a', 'b');
            expect(room.deliveredIds('b')).toEqual([message.id.msgId]);

            await room.end('b');

            expect(room.isConfirmedBy('a', message, 'b')).toBe(true);
        });

        it.each(['b', 'c'])('hears at once of a message that reaches a page (%s) right after it confirmed because it goes', async (leaver) => {
            const room = new EdgeRoom({ layout: TWO_AND_ONE, policy: toHoldPolicy(2_000) });
            await room.page('a').enqueue(createRoomSend('a', 'one'));
            await room.run(100);
            room.page('b').flushConfirmations();
            room.page('c').flushConfirmations();
            const message = createRoomSend('a', 'two');
            await room.page('a').enqueue(message);
            await room.exchange();

            expect(room.deliveredIds(leaver)).toContain(message.id.msgId);
            expect(room.isConfirmedBy('a', message, leaver)).toBe(true);
        });
    });

    describe('to a page that joined while earlier messages are still open', () => {
        /** `e` joins after two messages, which stay open as the page `c` never confirms. */
        async function createRoomWithLateJoiner(policy: EdgeDeliveryPolicy) {
            const sessionIds = Object.keys(TREE);
            const room = new EdgeRoom({ layout: TREE, policy });
            const before = toOriginSnapshotAfterLeave(createOriginSnapshot(sessionIds, 4), 'e');
            room.pages.forEach((page) => page.acceptSnapshot(before));
            room.loses = ({ fromPeerId }) => fromPeerId === 'c';
            await room.page('a').enqueue(createRoomSend('a', 'first'));
            await room.page('a').enqueue(createRoomSend('a', 'second'));
            await room.run(50);
            room.pages.forEach((page) => page.acceptSnapshot(createOriginSnapshot(sessionIds, 6)));
            const isCopyToJoiner = (frame: EdgeRoomFrame) => isCopy(frame) && frame.toPeerId === 'e';
            return {
                room,
                send: async (text: string, arrivesAtJoiner: boolean) => {
                    room.loses = (frame) => frame.fromPeerId === 'c' || (!arrivesAtJoiner && isCopyToJoiner(frame));
                    const message = createRoomSend('a', text);
                    await room.page('a').enqueue(message);
                    await room.run(25);
                    room.loses = ({ fromPeerId }) => fromPeerId === 'c';
                    return message.id.msgId;
                },
                readAsks: () =>
                    room.carried.filter(({ fromPeerId, message }) => fromPeerId === 'e' && message.payload.typeId === AL_EDGE_CONFIRMATION_TYPE_ID)
                        .flatMap(({ message }) => decodeEdgeStatements(message, 'a')).filter(({ asksThrough }) => asksThrough !== undefined)
            };
        }

        it('repairs a loss among its first messages when it asks, and nothing from before it came', async () => {
            const { room, send, readAsks } = await createRoomWithLateJoiner(LATE_RESEND_POLICY);

            const third = await send('third', true);
            await room.run(300);
            expect(readAsks()).toEqual([]);
            const fourth = await send('fourth', false);
            const fifth = await send('fifth', true);
            await room.run(1_000);

            expect(readAsks().length).toBeGreaterThan(0);
            expect(room.deliveredIds('e')).toEqual([third, fifth, fourth]);
        });

        it('gets the message before its first one by the sender\'s timer, as it cannot know that it was meant for it', async () => {
            const { room, send, readAsks } = await createRoomWithLateJoiner(EDGE_DELIVERY_DEFAULT_POLICY);

            const third = await send('third', false);
            const fourth = await send('fourth', true);
            await room.run(1_000);

            expect(readAsks()).toEqual([]);
            expect(room.deliveredIds('e')).toEqual([fourth, third]);
        });
    });

    it('ends after 8 s and names the player it did not reach, which hands it to the fallback carrier', async () => {
        const room = new EdgeRoom({ layout: TREE });
        room.loses = (frame) => isCopy(frame) && frame.toPeerId === 'd';
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);

        await room.run(7_900, 100);
        expect(room.readReceipts('a', message).some(({ kind }) => kind === 'receipt-exhausted')).toBe(false);
        await room.run(200);

        expect(room.readReceipts('a', message).at(-1)).toMatchObject({
            kind: 'receipt-exhausted',
            cause: 'budget',
            confirmedPeerIds: ['b', 'c', 'e'],
            unconfirmedPeerIds: ['d']
        });
        const copies = room.countCopiesTo('d');
        await room.run(3_000, 100);
        expect(room.countCopiesTo('d')).toBe(copies);
    });

    it.each([
        ['this way', undefined],
        ['today\'s way', []]
    ])('ends over %s with a missing player named, also one that has left', async (_name, sendingSessionIds) => {
        const room = new EdgeRoom({ layout: TREE, sendingSessionIds });
        room.loses = ({ fromPeerId, toPeerId }) => fromPeerId === 'e' || toPeerId === 'e';
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.run(100);
        room.page('a').acceptSnapshot(toOriginSnapshotAfterLeave(createOriginSnapshot(Object.keys(TREE), 4), 'e'));

        await room.run(16_000, 100);

        expect(room.readReceipts('a', message).at(-1)).toMatchObject({
            kind: 'receipt-exhausted',
            cause: 'budget',
            confirmedPeerIds: ['b', 'c', 'd'],
            unconfirmedPeerIds: ['e'],
            outsideAudiencePeerIds: []
        });
    });

    it.each<[string, number, Partial<ALMessage>]>([
        ['by default', 8_000, {}],
        ['whose receipt time is 500 ms', 2_000, { qos: { ack: { algo: 'receiver', opts: { timeoutMs: 500 } } } }],
        ['with one more attempt', 4_000, { qos: { retry: { algo: 'exp-backoff', opts: { maxAttempts: 1 } } } }]
    ])('ends a message %s after %i ms over both ways', async (_name, endsAfterMs, change) => {
        for (const sendingSessionIds of [undefined, []]) {
            const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] }, sendingSessionIds });
            room.loses = () => true;
            const message: ALMessage = { ...createRoomSend('a', 'hello'), ...change };
            const sentAtMs = Date.now();
            await room.page('a').enqueue(message, 'hand-over');
            await room.run(endsAfterMs + 1_000, 50);

            const [end] = room.readReceipts('a', message);
            expect(end).toMatchObject({ kind: 'receipt-exhausted', unconfirmedPeerIds: ['b'] });
            expect(Math.abs(end!.atMs - sentAtMs - endsAfterMs)).toBeLessThan(200);
        }
    });

    describe('to a player', () => {
        /** When each copy of one more message left for the player, in seconds since its send. */
        async function readCopySeconds(room: EdgeRoom): Promise<readonly number[]> {
            const loses = room.loses;
            const sentAtMs = Date.now();
            const copiesAtMs: number[] = [];
            room.loses = (frame) => {
                if (isCopy(frame)) {
                    copiesAtMs.push(Date.now() - sentAtMs);
                }
                return loses(frame);
            };
            await room.page('a').enqueue(createRoomSend('a', 'hello'), 'hand-over');
            await room.run(8_500, 50);
            room.loses = loses;
            return copiesAtMs.map((atMs) => Math.round(atMs / 1_000));
        }

        it('who cannot be reached goes again every 2 s, also the next message', async () => {
            const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] } });
            room.loses = () => true;

            expect(await readCopySeconds(room)).toEqual([0, 2, 4, 6]);
            expect(await readCopySeconds(room)).toEqual([0, 2, 4, 6]);
        });

        it('whose confirmations come late goes no second time once the page has measured that', async () => {
            const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] } });
            room.linkDelayMs = 2_500;

            expect(await readCopySeconds(room)).toEqual([0, 2, 4]);
            expect(await readCopySeconds(room)).toEqual([0]);
        });
    });

    it('names everybody as missing when nobody confirmed and the page does not know who is in the room', async () => {
        const room = new EdgeRoom({ layout: TREE });
        room.loses = () => true;
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.run(200);
        room.page('a').forgetSnapshot();

        await room.run(8_200, 100);

        expect(room.readReceipts('a', message)).toMatchObject([{
            kind: 'receipt-exhausted',
            confirmedPeerIds: [],
            unconfirmedPeerIds: ['b', 'c', 'd', 'e']
        }]);
    });

    it('goes again soon after the page knows its room again, and counts nobody as left meanwhile', async () => {
        const room = new EdgeRoom({ layout: TREE });
        room.loses = () => true;
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.run(200);
        room.page('a').forgetSnapshot();
        await room.run(1_500);

        room.loses = () => false;
        room.page('a').acceptSnapshot(createOriginSnapshot(Object.keys(TREE), 4));
        await room.run(400);

        expect(room.deliveredIds('e')).toEqual([message.id.msgId]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true });
    });

    it.each([
        ['this way', undefined],
        ['today\'s way', []]
    ])('answers over %s that a message sent twice is a duplicate, and carries on with the next', async (_name, sendingSessionIds) => {
        const room = new EdgeRoom({ layout: TREE, sendingSessionIds });
        const [message, next] = [createRoomSend('a', 'hello'), createRoomSend('a', 'next')];

        await room.page('a').enqueue(message);
        const second = await room.page('a').enqueue(message);
        await room.run(200);
        await room.page('a').enqueue(next);
        await room.run(200);

        expect(second).toMatchObject({ verdict: { kind: 'duplicate' }, trackedReceiptAlgo: 'receiver' });
        expect(room.deliveredIds('d')).toEqual([message.id.msgId, next.id.msgId]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true });
        expect(room.readReceipts('a', next).at(-1)).toMatchObject({ complete: true });
    });

    it('makes nobody ask for a message that the carrier refused, which another carrier took', async () => {
        const room = new EdgeRoom({ layout: TREE });
        // The first message stays open, so what follows it is still asked for.
        room.loses = ({ fromPeerId, message }) => fromPeerId === 'c' && message.payload.typeId === AL_EDGE_CONFIRMATION_TYPE_ID;
        await room.page('a').enqueue(createRoomSend('a', 'first'), 'hand-over');
        await room.run(100);
        const reopens = ['b', 'c'].map((peerId) => interruptLane(room, 'a', peerId));
        const refused = await room.page('a').enqueue(createRoomSend('a', 'refused'), 'hand-over');
        reopens.forEach((reopen) => reopen());
        await room.page('a').enqueue(createRoomSend('a', 'third'), 'hand-over');
        await room.run(300);

        expect(refused.verdict.kind).toBe('unroutable');
        const statements = room.carried.flatMap(({ message }) =>
            message.payload.typeId === AL_EDGE_CONFIRMATION_TYPE_ID ? decodeEdgeStatements(message, 'a') : []
        );
        expect(statements.filter(({ asksThrough }) => asksThrough !== undefined)).toEqual([]);
        expect(statements.at(-1)).toMatchObject({ ranges: [[1, 2]] });
    });

    it.each([
        ['this way', undefined],
        ['today\'s way', []]
    ])('takes a message over %s only once, also when everybody has it already', async (_name, sendingSessionIds) => {
        const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] }, sendingSessionIds });
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.run(300);

        const again = await room.page('a').enqueue(message);
        await room.run(300);

        expect(again.verdict.kind).toBe('duplicate');
        expect(room.deliveredIds('b')).toEqual([message.id.msgId]);
    });

    it.each([
        ['this way', undefined],
        ['today\'s way', []]
    ])('sends nothing over %s of a message that was cancelled before it came', async (_name, sendingSessionIds) => {
        const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] }, sendingSessionIds });
        const message = createRoomSend('a', 'hello');
        room.page('a').cancel(message);

        await room.page('a').enqueue(message);
        await room.run(3_000, 100);

        expect(room.carried).toEqual([]);
    });

    it('stops sending a message its sender cancelled', async () => {
        const room = new EdgeRoom({ layout: TREE });
        room.loses = isCopy;
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.run(100);

        room.page('a').cancel(message);
        const copies = room.carried.filter(isCopy).length;
        await room.run(3_000, 100);

        expect(room.carried.filter(isCopy)).toHaveLength(copies);
    });

    describe.each([
        ['this way', undefined],
        ['today\'s way', []]
    ])('behind a channel that is not open, over %s', (_name, sendingSessionIds) => {
        /** A send whose channel was away for `ms`, before the channel is back. */
        async function sendWhileAway(ms: number, message: ALMessage) {
            const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] }, sendingSessionIds });
            await room.page('a').readSent('b');
            const reopen = interruptLane(room, 'a', 'b');
            await room.page('a').enqueue(message);
            await advanceSettlingWebCrypto(ms);
            return { room, reopen };
        }

        it('sends one copy when the channel is back, however long it was away', async () => {
            const { room, reopen } = await sendWhileAway(4_000, createRoomSend('a', 'hello'));
            reopen();
            await room.run(400);

            expect(room.carried.filter(({ toPeerId }) => toPeerId === 'b')).toHaveLength(1);
        });

        it.each(['cancelled', 'handed over'])('sends nothing of a message that was %s', async (end) => {
            const message = createRoomSend('a', 'hello');
            const { room, reopen } = await sendWhileAway(2_000, message);
            if (end === 'cancelled') {
                room.page('a').cancel(message);
            }
            if (end === 'handed over') {
                await room.page('a').handOver(message.id.msgId);
            }
            await advanceSettlingWebCrypto(50);
            reopen();
            await room.run(3_000, 100);

            expect(room.carried).toEqual([]);
        });

        it('still delivers a message after 12 s, where no other carrier took it', async () => {
            const message = createRoomSend('a', 'hello');
            const { room, reopen } = await sendWhileAway(12_000, message);
            reopen();
            await room.run(400);

            expect(room.deliveredIds('b')).toEqual([message.id.msgId]);
        });
    });

    describe.each([
        ['this way', undefined],
        ['today\'s way', []]
    ])('over a full channel, %s', (_name, sendingSessionIds) => {
        async function createFullRoom() {
            const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] }, sendingSessionIds });
            await room.page('a').readSent('b');
            return { room, drain: fillLane(room, 'a', 'b') };
        }

        it('keeps the message and sends it when there is room, also with a fallback carrier', async () => {
            const { room, drain } = await createFullRoom();
            const message = createRoomSend('a', 'hello');
            const admitted = await room.page('a').enqueue(message, 'hand-over');
            drain();
            await room.run(300);

            expect(admitted.verdict.kind).toBe('admitted');
            expect(room.deliveredIds('b')).toEqual([message.id.msgId]);
        });

        it.each(['hold', 'hand-over'] as const)('refuses a message whose application asks for that (%s)', async (carrierGap) => {
            const { room, drain } = await createFullRoom();
            const message: ALMessage = { ...createRoomSend('a', 'hello'), qos: { congestion: { algo: 'reject' } } };
            const refused = await room.page('a').enqueue(message, carrierGap);
            drain();

            expect(refused.verdict).toMatchObject({ kind: 'refused', reason: 'congested' });
        });

        it.each(['hold', 'hand-over'] as const)('refuses a best-effort message that asks for a receipt (%s)', async (carrierGap) => {
            const { room, drain } = await createFullRoom();
            const message: ALMessage = { ...createRoomSend('a', 'hello'), delivery: { reliability: 'best-effort', ack: 'receiver' } };
            const refused = await room.page('a').enqueue(message, carrierGap);
            drain();
            await room.run(300);

            expect(refused.verdict).toMatchObject({ kind: 'refused', reason: 'congested' });
            expect(room.deliveredIds('b')).toEqual([]);
        });

        it('goes on sending for a page whose strict message was lost before its channel filled', async () => {
            const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] }, sendingSessionIds });
            room.loses = () => true;
            await room.page('a').enqueue({ ...createRoomSend('a', 'strict'), qos: { congestion: { algo: 'reject' } } });
            await room.run(100);
            const drain = fillLane(room, 'a', 'b');
            await room.run(4_000, 100);
            drain();
            room.loses = () => false;
            await room.page('a').enqueue(createRoomSend('a', 'next'));
            await room.run(3_000, 100);

            expect(room.deliveredIds('b')).toHaveLength(2);
        });
    });

    it('sends a confirmation once its full channel has room, so the message does not go again', async () => {
        const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] }, policy: LATE_RESEND_POLICY });
        await room.page('b').readSent('a');
        const drain = fillLane(room, 'b', 'a');
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.exchange();
        await advanceSettlingWebCrypto(100);
        drain();
        await room.run(1_500);

        expect(room.countCopiesTo('b')).toBe(1);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true });
    });

    it('sends a copy to nobody while the only link to its recipient is closed, and soon after it is open again', async () => {
        const room = new EdgeRoom({ layout: TREE });
        room.loses = (frame) => isCopy(frame) && frame.toPeerId === 'd';
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.run(200);
        room.loses = () => false;
        const reopen = interruptLane(room, 'a', 'b');
        await room.run(3_000);
        expect(room.countCopiesTo('c')).toBe(1);

        reopen();
        await room.run(400);

        expect(room.deliveredIds('d')).toEqual([message.id.msgId]);
    });

    it('goes again on time while another task of the page waits for its storage', async () => {
        const room = new EdgeRoom({ layout: TREE, otherTaskAnswerMs: 3_000 });
        let lost = 0;
        room.loses = (frame) => isCopy(frame) && frame.toPeerId === 'd' && (lost += 1) === 1;
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.run(2_400);

        expect(room.deliveredIds('d')).toEqual([message.id.msgId]);
        expect(room.readReceipts('a', message).at(-1)).toMatchObject({ complete: true });
    });

    it('leaves no copy behind a channel that is not open when the time ends and a fallback carrier takes over', async () => {
        const room = new EdgeRoom({ layout: { a: ['b'], b: ['a'] } });
        room.loses = () => true;
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message, 'hand-over');
        await room.exchange();
        const reopen = interruptLane(room, 'a', 'b');
        await advanceSettlingWebCrypto(8_200);
        expect(room.readReceipts('a', message)).toMatchObject([{ kind: 'receipt-exhausted' }]);

        reopen();
        await room.run(2_000, 100);

        expect(room.countCopiesTo('b')).toBe(1);
    });

    it.each([
        ['this way', undefined],
        ['today\'s way', []]
    ])('keeps over %s the copy that waits for one channel when another player gets a second', async (_name, sendingSessionIds) => {
        const room = new EdgeRoom({ layout: { a: ['b', 'c'], b: ['a'], c: ['a'] }, sendingSessionIds });
        await room.page('a').enqueue(createRoomSend('a', 'before'));
        await room.run(100);
        const reopen = interruptLane(room, 'a', 'c');
        room.loses = ({ toPeerId, message }) => toPeerId === 'b' && message.id.senderId === 'a';
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.run(25);
        room.loses = () => false;
        await room.page('a').enqueue(createRoomSend('a', 'after'));
        await room.run(250);

        reopen();
        await room.run(75);

        expect(room.deliveredIds('c')).toContain(message.id.msgId);
    });

    it('keeps today\'s way for a page whose setting is off, which still receives this way', async () => {
        const room = new EdgeRoom({ layout: TREE, sendingSessionIds: ['a'] });
        const [edge, today] = [createRoomSend('a', 'edge'), createRoomSend('c', 'today')];
        await room.page('a').enqueue(edge);
        await room.page('c').enqueue(today);
        await room.run(300);

        expect(room.deliveredIds('d')).toEqual([edge.id.msgId, today.id.msgId]);
        expect(room.readReceipts('c', today).at(-1)).toMatchObject({ complete: true });
        const fromC = room.carried.filter(({ message }: EdgeRoomFrame) => message.id.senderId === 'c');
        expect(fromC.filter(isCopy)).toEqual([]);
    });

    it('never counts a player of an older build as having the message', async () => {
        const room = new EdgeRoom({ layout: TREE, olderSessionIds: ['e'] });
        const message = createRoomSend('a', 'hello');
        await room.page('a').enqueue(message);
        await room.run(8_200, 100);

        expect(room.readReceipts('a', message).at(-1)).toMatchObject({
            kind: 'receipt-exhausted',
            unconfirmedPeerIds: ['e']
        });
        expect(room.page('e').delivered.some(({ id }: ALMessage) => id.msgId === message.id.msgId)).toBe(false);
    });
});
