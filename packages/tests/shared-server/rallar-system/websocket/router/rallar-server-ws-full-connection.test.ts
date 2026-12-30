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
        setUnsentBytes(r1, 1);
        setUnsentBytes(r2, 1);
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1')]);

        await advanceLiveRoomClock(fixture, 3 * ACK_TIMEOUT_MS);

        expect([r1, r2].map(readMessageCopies)).toEqual([['m-1'], ['m-1']]);
        expect(readLiveRoomReceiptLines(origin, 'm-1')).toEqual(['admitted:']);
    });

    it('leaves the receipt to complete when the first copy is confirmed at last', async () => {
        const { fixture, origin, r1, r2 } = await createFullConnectionCase();
        setUnsentBytes(r1, 1);
        setUnsentBytes(r2, 1);
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1')]);
        await advanceLiveRoomClock(fixture, 5 * ACK_TIMEOUT_MS);

        const { a, b } = fixture.instances;
        await confirmLiveRoomSends(fixture, [
            { instance: a, recipient: 'r1', msgId: 'm-1' },
            { instance: b, recipient: 'r2', msgId: 'm-1' }
        ]);

        expect(readLiveRoomReceiptLines(origin, 'm-1').at(-1)).toMatch(/^complete:/);
    });

    it('is written once the connection has held nothing unsent since', async () => {
        const { fixture, r2 } = await createFullConnectionCase();
        setUnsentBytes(r2, 1);
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1')]);

        setUnsentBytes(r2, 0);
        await advanceLiveRoomClock(fixture, ACK_TIMEOUT_MS);

        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-1']);
    });

    it('is written to a new connection of the same player, which never held the first', async () => {
        const { fixture, r2 } = await createFullConnectionCase();
        setUnsentBytes(r2, 1);
        await offerLiveRoomSends(fixture, [createReceiptedSend(fixture, 'm-1')]);

        const reconnected = await connectLiveRoomSession(fixture.instances.b, 'r2', undefined);
        setUnsentBytes(reconnected, 1);
        await advanceLiveRoomClock(fixture, 3 * ACK_TIMEOUT_MS);

        expect([r2, reconnected].map(readMessageCopies)).toEqual([['m-1'], ['m-1']]);
    });

    it('does not hold back a different message', async () => {
        const { fixture, r2 } = await createFullConnectionCase();
        setUnsentBytes(r2, 1);

        await offerLiveRoomSends(fixture, ['m-1', 'm-2'].map((msgId) => createReceiptedSend(fixture, msgId)));

        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-2']);
    });
});

describe('a live value for a connection that holds much unsent', () => {
    beforeEach(() => {
        vi.stubEnv('TRIAL_SERVER_LIVE_LIMIT', '1');
        onTestFinished(() => void vi.unstubAllEnvs());
    });

    it('is written below 8 KiB unsent and not from there on, on either instance', async () => {
        const { fixture, r1, r2 } = await createFullConnectionCase();
        setUnsentBytes(r1, LIVE_LIMIT_BYTES - 1);
        setUnsentBytes(r2, LIVE_LIMIT_BYTES);
        await offerLiveRoomSends(fixture, [createLiveValue(fixture, 'pose-1')]);

        setUnsentBytes(r1, LIVE_LIMIT_BYTES);
        setUnsentBytes(r2, 0);
        await offerLiveRoomSends(fixture, [createLiveValue(fixture, 'pose-2')]);

        expect([r1, r2].map(readMessageCopies)).toEqual([['pose-1'], ['pose-2']]);
    });

    it('does not hold back a message that asks a receipt, nor one that only lacks one', async () => {
        const { fixture, r2 } = await createFullConnectionCase();
        setUnsentBytes(r2, LIVE_LIMIT_BYTES);

        await offerLiveRoomSends(fixture, [
            createReceiptedSend(fixture, 'm-1'),
            createLiveRoomSend({ msgId: 'm-2', nowMs: fixture.clock.nowMs, lifetimeMs: LIFETIME_MS, ack: 'none' })
        ]);

        expect(readMessageCopies(r2)).toEqual(['m-1', 'm-2']);
    });
});

it('without the trial\'s switches the server writes every live value and every second copy into a full connection', async () => {
    const { fixture, r2 } = await createFullConnectionCase();
    setUnsentBytes(r2, LIVE_LIMIT_BYTES);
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

/** What the runtime says the socket holds unsent, from now on. */
function setUnsentBytes(socket: SimulatedWebSocket, bytes: number): void {
    Object.assign(socket, { getUnsentBytes: () => bytes });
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
