import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    decodeEdgeConfirmationBundle,
    type EdgeConfirmationFrame
} from '@shared/alm/edge-delivery/edge-confirmation-bundle.ts';
import { EdgeConfirmationJoin } from '@shared/alm/edge-delivery/edge-confirmation-join.ts';
import { toEdgeConfirmationMessage } from '@shared/alm/edge-delivery/edge-delivery-frames.ts';
import type { JsonObject } from '@shared/alm/edge-delivery/edge-wire-json.ts';
import type { ALOutboundPreparedSendResult, ALOutboundSettledSendResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { ORIGIN_ROOM } from '../../multicast/rtc-origin-overlay-fixture.ts';
import { createRoomSend } from './edge-delivery-room-fixture.ts';

const SENT: ALOutboundSettledSendResult = { status: 'sent', submissionAttempted: true };
const FULL: ALOutboundSettledSendResult = { status: 'not-ready', submissionAttempted: false, retryAfterMs: 50 };

interface WrittenFrame {
    readonly peerId: string;
    readonly atMs: number;
    readonly frame: EdgeConfirmationFrame['frame'];
}

function createConfirmation(selfSessionId: string) {
    const statement = { senderId: 'ann', stream: 's', ranges: [[1, 1]], latest: { position: 1, copyNumber: 1, heldMs: 0 }, asksThrough: undefined } as const;
    return toEdgeConfirmationMessage({ selfSessionId, groupRef: ORIGIN_ROOM, statements: [statement], takesOtherWay: false, nowMs: 0, expiresAtMs: 8_000 });
}

async function readSettled(result: ALOutboundPreparedSendResult): Promise<ALOutboundSettledSendResult> {
    return result.status === 'queued' ? await result.settled : result;
}

describe('the join of the confirmations that a page passes on', () => {
    const written: WrittenFrame[] = [];
    let join: EdgeConfirmationJoin;

    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(1_000_010);
        written.length = 0;
        join = new EdgeConfirmationJoin({ markMs: 25, timers: createDefaultTimers() });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    function hold(peerId: string, author: string, result: ALOutboundSettledSendResult): Promise<ALOutboundSettledSendResult> {
        return readSettled(join.hold(peerId, createConfirmation(author), async (frame) => {
            written.push({ peerId, atMs: Date.now(), frame });
            return result;
        }));
    }

    it('sends what it holds for one neighbour in one frame at the next mark of the clock, and tells each what became of it', async () => {
        const settled = [hold('up', 'bob', SENT), hold('side', 'cat', SENT)];
        await vi.advanceTimersByTimeAsync(10);
        settled.push(hold('up', 'dan', SENT));
        await vi.advanceTimersByTimeAsync(4);
        expect(written).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);

        expect(written.map(({ peerId, atMs }) => [peerId, atMs])).toEqual([['up', 1_000_025], ['side', 1_000_025]]);
        const wire: JsonObject = JSON.parse(JSON.stringify(written[0]!.frame));
        expect(decodeEdgeConfirmationBundle(wire).right!.map(({ id }) => id.senderId)).toEqual(['bob', 'dan']);
        expect(await Promise.all(settled)).toEqual([SENT, SENT, SENT]);
    });

    it('writes at once what it holds when the page goes, and holds nothing of what that page still signs', async () => {
        const settled = hold('up', 'bob', SENT);
        await join.flush(1_000_260);

        expect(written.map(({ atMs }) => atMs)).toEqual([1_000_010]);
        expect(await settled).toEqual(SENT);
        expect(join.isHeld(createConfirmation('bob'), 2)).toBe(false);

        await vi.advanceTimersByTimeAsync(1_000);
        expect(written).toHaveLength(1);
        expect(join.isHeld(createConfirmation('bob'), 2)).toBe(true);
    });

    it('has nothing to wait for when the page goes and it holds nothing', () => {
        expect(join.flush(1_000_260)).toBeUndefined();
    });

    it('tells each confirmation that the channel had no room, so each is tried again', async () => {
        const settled = [hold('up', 'bob', FULL), hold('up', 'cat', FULL)];
        await vi.advanceTimersByTimeAsync(25);

        expect(written).toHaveLength(1);
        expect(await Promise.all(settled)).toEqual([FULL, FULL]);
    });

    it('holds confirmations alone, and none at a page with one open link, which passes nothing on', () => {
        expect(join.isHeld(createConfirmation('bob'), 2)).toBe(true);
        expect(join.isHeld(createConfirmation('bob'), 1)).toBe(false);
        expect(join.isHeld(createRoomSend('ann', 'hello'), 2)).toBe(false);
    });
});
