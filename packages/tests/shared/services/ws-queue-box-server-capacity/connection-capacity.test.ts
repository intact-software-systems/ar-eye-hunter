import { describe, expect, it } from 'vitest';

import { WsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import {
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    type WsQueueBoxServerCapacityLimits
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { WsQueueBoxServerConnectionCapacity } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-connection-capacity.ts';

const T0 = 1_791_883_286_000;
/** Two frames a second with a burst of two: a spent frame token returns 500 ms later. */
const TWO_FRAME_LIMITS: WsQueueBoxServerCapacityLimits = {
    ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    connection: {
        ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.connection,
        frameRate: { perSecond: 2, burst: 2 },
        framesInFlight: 2
    }
};

describe('the WS server connection gate', () => {
    it('counts a frame past the frame burst once, spends nothing for it, and the next frame sees the same buckets', () => {
        const counts = new WsQueueBoxServerCapacityCounts(TWO_FRAME_LIMITS);
        const gate = new WsQueueBoxServerConnectionCapacity(counts);
        gate.admitFrame('connection', '{}', T0).settle();
        gate.admitFrame('connection', '{}', T0).settle();

        gate.admitFrame('connection', '{"a":1}', T0).settle();
        gate.admitFrame('connection', '{"a":1}', T0).settle();

        expect(counts.getCounts().refused).toMatchObject({ frameRate: 2, frameBytes: 0, framesInFlight: 0 });
        expect(counts.getCounts().peaks.deepestDraws.frameRate).toBe(2);
        expect(counts.getCounts().peaks.deepestDraws.frameBytes).toBe(4);
        gate.admitFrame('connection', '{}', T0 + 500).settle();
        expect(counts.getCounts().refused.frameRate).toBe(2);
    });

    it('holds an admitted frame in flight until it settles, and counts one past the limit as refused without holding it', () => {
        const counts = new WsQueueBoxServerCapacityCounts(TWO_FRAME_LIMITS);
        const gate = new WsQueueBoxServerConnectionCapacity(counts);
        const first = gate.admitFrame('connection', 'x'.repeat(10), T0);
        gate.admitFrame('connection', 'x'.repeat(20), T0);

        const refused = gate.admitFrame('connection', 'x'.repeat(30), T0 + 1_000);
        expect(refused.decision.left?.limit).toBe('frames-in-flight');
        refused.settle();

        expect(counts.getCounts().refused).toMatchObject({ frameRate: 0, framesInFlight: 1 });
        expect(counts.getCounts().peaks).toMatchObject({ framesInFlight: 2, bytesInFlight: 30 });
        first.settle();
        gate.admitFrame('connection', 'x'.repeat(40), T0 + 1_000);
        expect(counts.getCounts().refused.framesInFlight).toBe(1);
        expect(counts.getCounts().peaks).toMatchObject({ framesInFlight: 2, bytesInFlight: 60 });
    });

    it('counts the bytes in flight past their limit', () => {
        const limits: WsQueueBoxServerCapacityLimits = {
            ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
            connection: { ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.connection, bytesInFlight: 256 * 1024 }
        };
        const counts = new WsQueueBoxServerCapacityCounts(limits);
        const gate = new WsQueueBoxServerConnectionCapacity(counts);
        gate.admitFrame('connection', 'x'.repeat(200 * 1024), T0);

        gate.admitFrame('connection', 'x'.repeat(100 * 1024), T0);

        expect(counts.getCounts().refused).toMatchObject({ bytesInFlight: 1, framesInFlight: 0, frameBytes: 0 });
        expect(counts.getCounts().peaks.bytesInFlight).toBe(200 * 1024);
    });

    it('keeps one state per connection and drops a closed connection\'s state, so the next connection starts full', () => {
        const counts = new WsQueueBoxServerCapacityCounts(TWO_FRAME_LIMITS);
        const gate = new WsQueueBoxServerConnectionCapacity(counts);
        gate.admitFrame('first', '{}', T0).settle();
        gate.admitFrame('first', '{}', T0).settle();
        gate.admitFrame('second', '{}', T0).settle();
        expect(counts.getCounts().held.connections).toBe(2);

        gate.dropConnection('first');

        expect(counts.getCounts().held.connections).toBe(1);
        gate.admitFrame('first', '{}', T0).settle();
        gate.admitFrame('first', '{}', T0).settle();
        expect(counts.getCounts().refused.frameRate).toBe(0);
        expect(counts.getCounts().held.connections).toBe(2);
    });

    it('releases a frame that settles after its connection closed without touching the next connection\'s state', () => {
        const counts = new WsQueueBoxServerCapacityCounts(TWO_FRAME_LIMITS);
        const gate = new WsQueueBoxServerConnectionCapacity(counts);
        const held = gate.admitFrame('connection', '{}', T0);
        gate.dropConnection('connection');
        gate.admitFrame('connection', '{}', T0);
        gate.admitFrame('connection', '{}', T0);

        held.settle();
        gate.admitFrame('connection', '{}', T0 + 1_000);

        expect(counts.getCounts().refused.framesInFlight).toBe(1);
    });

    it('answers each frame\'s decision beside its settlement, and settles a frame once however often it is asked', () => {
        const counts = new WsQueueBoxServerCapacityCounts(TWO_FRAME_LIMITS);
        const gate = new WsQueueBoxServerConnectionCapacity(counts);
        const first = gate.admitFrame('connection', '{}', T0);
        gate.admitFrame('connection', '{}', T0);

        expect(first.decision.right).toEqual({ frameBytes: 2 });
        first.settle();
        first.settle();
        gate.admitFrame('connection', '{}', T0 + 1_000);
        gate.admitFrame('connection', '{}', T0 + 1_000);

        expect(counts.getCounts().refused.framesInFlight).toBe(1);
    });

    it('holds ten refusal NACK tokens an instant, spends one only for a NACK written, and refills one every 100 ms', () => {
        const gate = new WsQueueBoxServerConnectionCapacity(new WsQueueBoxServerCapacityCounts(TWO_FRAME_LIMITS));
        const reads = Array.from({ length: 20 }, () => gate.holdsRefusalNack('connection', T0));

        for (let index = 0; index < 10; index += 1) {
            gate.spendRefusalNack('connection', T0);
        }

        expect(reads.every(Boolean)).toBe(true);
        expect(gate.holdsRefusalNack('connection', T0)).toBe(false);
        expect(gate.holdsRefusalNack('connection', T0 + 99)).toBe(false);
        expect(gate.holdsRefusalNack('connection', T0 + 100)).toBe(true);
        expect(gate.holdsRefusalNack('other-connection', T0 + 100)).toBe(true);
    });

    it('keeps the refusal NACK budget in the connection\'s state, so a closed connection\'s successor starts full', () => {
        const counts = new WsQueueBoxServerCapacityCounts(TWO_FRAME_LIMITS);
        const gate = new WsQueueBoxServerConnectionCapacity(counts);
        gate.admitFrame('connection', '{}', T0).settle();
        for (let index = 0; index < 10; index += 1) {
            gate.spendRefusalNack('connection', T0);
        }
        expect(gate.holdsRefusalNack('connection', T0)).toBe(false);
        expect(counts.getCounts().held.connections).toBe(1);

        gate.dropConnection('connection');

        expect(gate.holdsRefusalNack('connection', T0)).toBe(true);
        expect(counts.getCounts().held.connections).toBe(1);
    });

    it('spends no frame token for a refusal NACK, since it judges incoming frames only', () => {
        const counts = new WsQueueBoxServerCapacityCounts(TWO_FRAME_LIMITS);
        const gate = new WsQueueBoxServerConnectionCapacity(counts);
        for (let index = 0; index < 10; index += 1) {
            gate.spendRefusalNack('connection', T0);
        }

        gate.admitFrame('connection', '{}', T0).settle();
        gate.admitFrame('connection', '{}', T0).settle();

        expect(counts.getCounts().refused.frameRate).toBe(0);
    });

    it('drops every connection\'s state when disposed', () => {
        const counts = new WsQueueBoxServerCapacityCounts(TWO_FRAME_LIMITS);
        const gate = new WsQueueBoxServerConnectionCapacity(counts);
        gate.admitFrame('first', '{}', T0);
        gate.admitFrame('second', '{}', T0);

        gate.dispose();

        expect(counts.getCounts().held.connections).toBe(0);
    });
});
