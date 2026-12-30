import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';

import type { SimulatedWebSocket } from '../../../../shared/native-websocket-fixture.ts';
import {
    advanceLiveRoomClock,
    confirmLiveRoomSends,
    connectLiveRoomSession,
    createLiveRoomClusterFixture,
    offerLiveRoomSends,
    readLiveRoomReceiptLines,
    readMessageCopies,
    type LiveRoomClusterFixture
} from './live-room-cluster-fixture.ts';
import { createLiveRoomSend, LIVE_ROOM_ORIGIN, LIVE_ROOM_SESSION_IDS, LiveRoom } from './live-room.ts';

const LIFETIME_MS = 30_000;
const ACK_TIMEOUT_MS = 2_000;
const LIVE_LIMIT_BYTES = 8_192;

/** A recipient on each instance: r1 beside the origin on the publishing one, r2 on the other. */
interface FullConnectionCase {
    readonly fixture: LiveRoomClusterFixture;
    readonly origin: SimulatedWebSocket;
    readonly r1: SimulatedWebSocket;
    readonly r2: SimulatedWebSocket;
}

describe('a second copy for a connection the first copy still waits in', () => {
    beforeEach(() => {
        vi.stubEnv('TRIAL_NO_SECOND_COPY', '1');
        onTestFinished(() => void vi.unstubAllEnvs());
    });

    it('is not written, on the publishing instance and on the other one', async () => {
        const { fixture, origin, r1, r2 } = await createFullConnectionCase();
        holdFrames(r1);
        holdFrames(r2);
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1')]);

        await advanceLiveRoomClock(fixture, 3 * ACK_TIMEOUT_MS);

        expect([r1, r2].map(readMessageCopies)).toEqual([['m-1'], ['m-1']]);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:']);
    });

    it('leaves the receipt to complete when the first copy is confirmed at last', async () => {
        const { fixture, origin, r1, r2 } = await createFullConnectionCase();
        holdFrames(r1);
        holdFrames(r2);
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1')]);
        await advanceLiveRoomClock(fixture, 5 * ACK_TIMEOUT_MS);

        const { a, b } = fixture.instances;
        await confirmLiveRoomSends(fixture, [
            { instance: a, recipient: 'r1', msgId: 'm-1' },
            { instance: b, recipient: 'r2', msgId: 'm-1' }
        ]);

        expect(readLiveRoomReceiptLines(origin, 'm-1').at(-1)).toMatch(/^complete:/);
    });

    it('is written once the first has left, though the connection was never empty since', async () => {
        const { fixture, r2 } = await createFullConnectionCase();
        const queue = holdFrames(r2);
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1')]);
        const firstCopyBytes = queue.unsentBytes;
        queue.add(5_000);

        queue.drain(firstCopyBytes - 1);
        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS);
        expect(readMessageCopies(r2)).toEqual(['m-1']);

        queue.drain(1);
        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS);
        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-1']);
    });

    it('is written to a new connection of the same player, which never held the first', async () => {
        const { fixture, r2 } = await createFullConnectionCase();
        holdFrames(r2);
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1')]);

        const reconnected = await connectLiveRoomSession(fixture.instances.b, 'r2', undefined);
        holdFrames(reconnected);
        await advanceLiveRoomClock(fixture, 3 * ACK_TIMEOUT_MS);

        expect([r2, reconnected].map(readMessageCopies)).toEqual([['m-1'], ['m-1']]);
    });

    it('is written when the first copy\'s write failed', async () => {
        const { fixture, r2 } = await createFullConnectionCase();
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        holdFrames(r2).add(5_000);
        const send = r2.send.bind(r2);
        r2.send = () => {
            throw new Error('the socket refused the frame');
        };
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1')]);
        r2.send = send;

        await advanceLiveRoomClock(fixture, 3 * ACK_TIMEOUT_MS);

        expect(readMessageCopies(r2)).toEqual(['m-1']);
    });

    it('does not hold back a different message', async () => {
        const { fixture, r2 } = await createFullConnectionCase();
        holdFrames(r2);

        await offerLiveRoomSends(fixture, ['m-1', 'm-2'].map((msgId) => createReceiptedSend(fixture, msgId)));

        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-2']);
    });

    it('does not take another sender\'s message for the one that waits, though both carry one message id', async () => {
        const { fixture, r2 } = await createFullConnectionCase();
        holdFrames(r2);
        const first = createReceiptedSend(fixture, 'm-1');

        for (const senderId of [LIVE_ROOM_ORIGIN, 'r1', LIVE_ROOM_ORIGIN]) {
            fixture.instances.b.service.sendToTargetsWithResult({
                message: { ...first, id: { ...first.id, senderId } },
                sentPositions: null,
                recipientSessionIds: ['r2']
            });
        }

        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-1']);
    });
});

describe('a live value for a connection that holds much unsent', () => {
    beforeEach(() => {
        vi.stubEnv('TRIAL_SERVER_LIVE_LIMIT', '1');
        onTestFinished(() => void vi.unstubAllEnvs());
    });

    it('is written below 8 KiB unsent and not from there on, on either instance', async () => {
        const { fixture, r1, r2 } = await createFullConnectionCase();
        const [queue1, queue2] = [holdFrames(r1), holdFrames(r2)];
        queue1.add(LIVE_LIMIT_BYTES - 1);
        queue2.add(LIVE_LIMIT_BYTES);
        await offerLiveRoomSends(fixture, [createLiveValue(fixture, 'pose-1')]);

        queue2.drain(1);
        await offerLiveRoomSends(fixture, [createLiveValue(fixture, 'pose-2')]);

        expect([r1, r2].map(readMessageCopies)).toEqual([['pose-1'], ['pose-2']]);
    });

    it('does not hold back a message that asks a receipt, a latest-wins one too, nor one that only lacks a receipt', async () => {
        const { fixture, r2 } = await createFullConnectionCase();
        holdFrames(r2).add(LIVE_LIMIT_BYTES);

        await offerLiveRoomSends(fixture, [
            createReceiptedSend(fixture, 'm-1'),
            createLiveRoomSend({ msgId: 'm-2', nowMs: fixture.clock.nowMs, lifetimeMs: LIFETIME_MS, ack: 'none' }),
            { ...createLiveValue(fixture, 'pose-1'), delivery: { reliability: 'best-effort', ack: 'receiver' } }
        ]);

        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-2', 'pose-1']);
    });
});

it('without the trial\'s switches the server writes every live value and every second copy into a full connection', async () => {
    const { fixture, r2 } = await createFullConnectionCase();
    holdFrames(r2).add(LIVE_LIMIT_BYTES);
    await offerLiveRoomSends(fixture, [createLiveValue(fixture, 'pose-1'), createReceiptedSend(fixture, 'm-1')]);

    await advanceLiveRoomClock(fixture, 3 * ACK_TIMEOUT_MS);

    expect(readMessageCopies(r2)).toEqual(['pose-1', 'm-1', 'm-1', 'm-1', 'm-1']);
});

async function createFullConnectionCase(): Promise<FullConnectionCase> {
    const fixture = await createLiveRoomClusterFixture({
        room: new LiveRoom(LIVE_ROOM_SESSION_IDS),
        volatileInbound: false,
        livePublication: true
    });
    const { a, b } = fixture.instances;
    return {
        fixture,
        origin: await connectLiveRoomSession(a, LIVE_ROOM_ORIGIN, undefined),
        r1: await connectLiveRoomSession(a, 'r1', undefined),
        r2: await connectLiveRoomSession(b, 'r2', undefined)
    };
}

/** The frames a socket took and has not handed to the network. */
interface HeldFrames {
    readonly unsentBytes: number;
    add(bytes: number): void;
    drain(bytes: number): void;
}

/** From now on every frame written to the socket waits, until the case drains it. */
function holdFrames(socket: SimulatedWebSocket): HeldFrames {
    let queuedBytes = 0;
    let drainedBytes = 0;
    const send = socket.send.bind(socket);
    socket.send = (frame) => {
        queuedBytes += String(frame).length;
        return send(frame);
    };
    Object.assign(socket, {
        getUnsentBytes: () => queuedBytes - drainedBytes,
        getQueuedBytes: () => queuedBytes
    });
    return {
        get unsentBytes() {
            return queuedBytes - drainedBytes;
        },
        add: (bytes) => void (queuedBytes += bytes),
        drain: (bytes) => void (drainedBytes += bytes)
    };
}

function createReceiptedSend(fixture: LiveRoomClusterFixture, msgId: string): ALMessage {
    return createLiveRoomSend({ msgId, nowMs: fixture.clock.nowMs, lifetimeMs: LIFETIME_MS, ack: 'receiver' });
}

/** The envelope a `live` channel sends: best-effort, volatile, latest-wins and without a receipt. */
function createLiveValue(fixture: LiveRoomClusterFixture, msgId: string): ALMessage {
    return {
        ...createLiveRoomSend({ msgId, nowMs: fixture.clock.nowMs, lifetimeMs: 1_000, ack: 'none' }),
        delivery: { reliability: 'best-effort', ack: 'none' },
        qos: {
            durability: { algo: 'volatile' },
            supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'pose' } }
        }
    };
}
