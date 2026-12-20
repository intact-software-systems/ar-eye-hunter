import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOrderingTrackSnapshot, ALSeqRange } from '@shared/al-contracts/al-runtime.ts';
import type { ALInboundBufferedCopy } from '@shared/alm/inbound/admission/al-inbound-delivery-progress.ts';
import type { ALOrderingObserver } from '@shared/alm/inbound/admission/resolve-al-ordering-observer-role.ts';
import {
    computeALOrderingHeldEntry,
    isALOrderingHeldStartRange,
    type ALOrderingHeldEntry
} from '@shared/alm/inbound/gap-renewal/compute-al-ordering-held-entry.ts';
import type { ALSessionConversation } from '@shared/alm/inbound/session-conversation/al-session-conversation.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };

describe('the bounded hold: a track opened at its start whose last gap renewal went unanswered', () => {
    it('enters at its lowest live copy and releases that copy and its contiguous live successors', () => {
        const result = endHold({ live: [recordedMessage(2, {}), recordedMessage(3, {})] });

        expect(result).toEqual({
            kind: 'entered',
            trackKey: expect.any(String),
            msg: recordedMessage(2, {}),
            observation: {
                status: 'entered',
                trackKey: expect.any(String),
                seq: 2,
                expectedSeq: 4,
                lastContiguousSeq: 3,
                missingRanges: [],
                releasableSeqs: [2, 3],
                priorSeq: 1
            },
            nextSnapshot: { lastContiguousSeq: 3, bufferedSeqs: [], updatedAtMs: 1_001 },
            passedPriorSeqs: {},
            completesThrough: {}
        });
    });

    it('keeps a live successor past a further gap buffered behind the new position', () => {
        const result = endHold({
            snapshot: { lastContiguousSeq: 0, bufferedSeqs: [2, 5], updatedAtMs: 1_000 },
            live: [recordedMessage(2, {}), recordedMessage(5, {})]
        });

        expect(result).toMatchObject({ kind: 'entered', observation: { seq: 2, lastContiguousSeq: 2, releasableSeqs: [2] } });
        expect(result?.nextSnapshot).toEqual({ lastContiguousSeq: 2, bufferedSeqs: [5], updatedAtMs: 1_001 });
    });

    it('releases a live successor whose own record names the lowest copy as its prior', () => {
        const result = endHold({
            snapshot: { lastContiguousSeq: 0, bufferedSeqs: [2, 5], updatedAtMs: 1_000 },
            live: [recordedMessage(2, {}), recordedMessage(5, { receiver: 2 })]
        });

        expect(result).toMatchObject({ kind: 'entered', observation: { lastContiguousSeq: 5, releasableSeqs: [2, 5] } });
    });

    it('passes an expired lower copy and enters at the lowest copy still live, whatever revealed the range', () => {
        const result = endHold({ live: [recordedMessage(3, {})] });

        expect(result).toMatchObject({ kind: 'entered', msg: recordedMessage(3, {}), observation: { seq: 3, releasableSeqs: [3] } });
        expect(result?.nextSnapshot).toEqual({ lastContiguousSeq: 3, bufferedSeqs: [], updatedAtMs: 1_001 });
    });

    it('passes an expired copy between live ones, so the released run continues past it', () => {
        const result = endHold({
            snapshot: { lastContiguousSeq: 0, bufferedSeqs: [3, 4, 5], updatedAtMs: 1_000 },
            live: [recordedMessage(3, {}), recordedMessage(5, {})]
        });

        expect(result).toMatchObject({
            kind: 'entered',
            observation: { seq: 3, lastContiguousSeq: 5, releasableSeqs: [3, 5] },
            passedPriorSeqs: { 5: 3 }
        });
        expect(result?.nextSnapshot).toEqual({ lastContiguousSeq: 5, bufferedSeqs: [], updatedAtMs: 1_001 });
    });

    it('passes an expired copy after the released run, and the run\'s last copy completes the track through it', () => {
        const result = endHold({
            snapshot: { lastContiguousSeq: 0, bufferedSeqs: [3, 4, 6], updatedAtMs: 1_000 },
            live: [recordedMessage(3, {}), recordedMessage(6, {})]
        });

        expect(result).toMatchObject({
            kind: 'entered',
            observation: { seq: 3, lastContiguousSeq: 4, expectedSeq: 5, releasableSeqs: [3] },
            completesThrough: { 3: 4 }
        });
        expect(result?.nextSnapshot).toEqual({ lastContiguousSeq: 4, bufferedSeqs: [6], updatedAtMs: 1_001 });
    });

    it('passes every buffered sequence and releases nothing when every held copy expired', () => {
        expect(endHold({ live: [] })).toEqual({
            kind: 'passed',
            trackKey: expect.any(String),
            nextSnapshot: { lastContiguousSeq: 3, bufferedSeqs: [], updatedAtMs: 1_001 }
        });
    });

    it.each<[string, Partial<EndHoldInput>]>([
        ['a track that delivered something', { snapshot: { lastContiguousSeq: 1, bufferedSeqs: [3], updatedAtMs: 1_000 } }],
        ['a timer that holds no start', { heldStart: false }],
        ['a track past its TTL', { snapshot: { lastContiguousSeq: 0, bufferedSeqs: [2, 3], updatedAtMs: -60_000 } }],
        ['a track with nothing buffered', { snapshot: { lastContiguousSeq: 0, bufferedSeqs: [], updatedAtMs: 1_000 } }]
    ])('holds no start for %s, which keeps today\'s behaviour', (_name, overrides) => {
        expect(endHold(overrides)).toBeUndefined();
    });

    it('releases a successor rewritten past a deleted copy at the prior the rewrite set, though its record names that copy', () => {
        const result = endHold({
            snapshot: { lastContiguousSeq: 0, bufferedSeqs: [3, 5, 7], updatedAtMs: 1_000 },
            live: [recordedMessage(3, { receiver: 1 }), recordedMessage(7, { receiver: 5 })],
            rewrittenPriorSeqs: { 7: 3 }
        });

        expect(result).toMatchObject({ kind: 'entered', observation: { seq: 3, lastContiguousSeq: 7, releasableSeqs: [3, 7] } });
        expect(result?.nextSnapshot).toEqual({ lastContiguousSeq: 7, bufferedSeqs: [], updatedAtMs: 1_001 });
    });

    it('enters the WS server at its lowest live copy and releases a successor whose carrier prior names it', () => {
        const result = endHold({
            snapshot: { lastContiguousSeq: 0, bufferedSeqs: [3, 5], updatedAtMs: 1_000 },
            live: [wsLegMessage(3, 2), wsLegMessage(5, 3)]
        });

        expect(result).toMatchObject({ kind: 'entered', observation: { seq: 3, lastContiguousSeq: 5, releasableSeqs: [3, 5] } });
        expect(result?.nextSnapshot).toEqual({ lastContiguousSeq: 5, bufferedSeqs: [], updatedAtMs: 1_001 });
    });

    it('releases, at the WS server, a successor whose carrier prior the entry passed', () => {
        // Both copies name the WS send 2, which never came: the server confirmed 3 before the origin sent 5, so 5's walk
        // passed 3, and 4 went over RTC or ended. Entering at 3 passes 2, so 5 waits on nothing the track lacks.
        const result = endHold({
            snapshot: { lastContiguousSeq: 0, bufferedSeqs: [3, 5], updatedAtMs: 1_000 },
            live: [wsLegMessage(3, 2), wsLegMessage(5, 2)]
        });

        expect(result).toMatchObject({ kind: 'entered', observation: { seq: 3, lastContiguousSeq: 5, releasableSeqs: [3, 5] } });
        expect(result?.nextSnapshot).toEqual({ lastContiguousSeq: 5, bufferedSeqs: [], updatedAtMs: 1_001 });
    });
});

describe('the bounded hold on a session\'s record its last write no longer keeps', () => {
    // Last written at 1 s, kept 60 s from it; the copies it names can be delivered until 90 s.
    const conversation: ALSessionConversation = {
        orderingKey: 'conversation',
        senderId: 'sender',
        epoch: 0,
        lastContiguousSeq: 0,
        bufferedSeqs: [2, 3],
        updatedAtMs: 1_000,
        gaps: [],
        arrived: [2, 3].map((seq) => ({
            seq,
            expiresAtMs: 120_000,
            deliverableUntilMs: 90_000,
            message: { senderId: 'sender', msgId: `message-${seq}` }
        })),
        notices: []
    };

    it('enters while a copy it names can still be delivered', () => {
        expect(endHold({ snapshot: conversation, nowMs: 89_999 })).toMatchObject({ kind: 'entered', observation: { seq: 2 } });
    });

    it('holds nothing once no copy it names can be delivered', () => {
        expect(endHold({ snapshot: conversation, nowMs: 90_000 })).toBeUndefined();
    });
});

describe('the bounded hold at the WS server, past a stored copy', () => {
    it('releases a stored copy below one released at the position it enters at, in order, and lets none go', () => {
        // 5 waits on 4, which ended at the origin; 6 names 3, so the origin awaited neither 4 nor 5 when it sent 6.
        const result = endHold({
            snapshot: { lastContiguousSeq: 0, bufferedSeqs: [3, 5, 6], updatedAtMs: 1_000 },
            live: [wsLegMessage(3, 2), wsLegMessage(5, 4), wsLegMessage(6, 3)]
        });

        expect(result).toMatchObject({ kind: 'entered', observation: { seq: 3, lastContiguousSeq: 6, releasableSeqs: [3, 5, 6] } });
        expect(result?.nextSnapshot).toEqual({ lastContiguousSeq: 6, bufferedSeqs: [], updatedAtMs: 1_001 });
    });
});

describe('the timer of a held start range, as the admission that arms it decides', () => {
    it('holds the range 1..p the first recorded copy revealed', () => {
        expect(isHeldStartRange({})).toBe(true);
    });

    it.each<[string, Partial<HeldStartRangeInput>]>([
        ['a range above the track\'s start', { range: { from: 3, to: 4 } }],
        ['a revealing copy no authority recorded', { revealing: orderedMessage(2) }],
        ['a revealing copy frozen to another audience', { revealing: recordedMessage(2, {}, ['other']) }],
        ['a plan that repairs no gap', { repairsGaps: false }],
        ['a latest-wins plan', { latestWins: true }]
    ])('holds no start for %s', (_name, overrides) => {
        expect(isHeldStartRange(overrides)).toBe(false);
    });

    it('holds, at the WS server, the one WS send a first WS-leg copy\'s carrier prior names', () => {
        expect(isHeldStartRange({ observer: 'every-track', range: { from: 2, to: 2 }, revealing: wsLegMessage(3, 2) }))
            .toBe(true);
    });

    it.each<[string, Partial<HeldStartRangeInput>]>([
        ['a range that does not start at the carrier prior', { range: { from: 1, to: 2 } }],
        ['a copy that follows no WS send', { revealing: wsLegMessage(3, 0), range: { from: 0, to: 0 } }],
        ['a copy that states no carrier prior', { revealing: recordedMessage(3, {}) }],
        ['a plan that repairs no gap', { repairsGaps: false }]
    ])('holds no start at the WS server for %s', (_name, overrides) => {
        expect(isHeldStartRange({
            observer: 'every-track',
            range: { from: 2, to: 2 },
            revealing: wsLegMessage(3, 2),
            ...overrides
        })).toBe(false);
    });

    it('never holds a session\'s start by a carrier prior', () => {
        expect(isHeldStartRange({ range: { from: 2, to: 2 }, revealing: wsLegMessage(3, 2) })).toBe(false);
    });
});

interface HeldStartRangeInput {
    readonly observer: ALOrderingObserver;
    readonly range: ALSeqRange;
    /** The copy that revealed the range. */
    readonly revealing: ALMessage;
    readonly latestWins: boolean;
    readonly repairsGaps: boolean;
}

/** Absent fields: the start range `1..1` recorded copy 2 revealed, under a gap-repairing plan. */
function isHeldStartRange(input: Partial<HeldStartRangeInput>): boolean {
    return isALOrderingHeldStartRange({
        range: input.range ?? { from: 1, to: 1 },
        start: {
            msg: input.revealing ?? recordedMessage(2, {}),
            selfPeerId: 'receiver',
            observer: input.observer ?? 'addressed',
            evictedTrack: false,
            latestWins: input.latestWins ?? false,
            repairsGaps: input.repairsGaps ?? true
        }
    });
}

interface EndHoldInput {
    readonly heldStart: boolean;
    /** The WS server's snapshot. */
    readonly snapshot: ALOrderingTrackSnapshot | undefined;
    readonly live: readonly ALMessage[];
    /** Each live copy rewritten past a slot a newer message of its supersedence key deleted, by the prior it set. */
    readonly rewrittenPriorSeqs: Readonly<Record<number, number>>;
    readonly nowMs: number;
}

/** Absent fields: a timer holding the start, copies 2 and 3 held and live, at 1 ms after the snapshot's last write. */
function endHold(input: Partial<EndHoldInput>): ALOrderingHeldEntry | undefined {
    return computeALOrderingHeldEntry({
        trackKey: 'conversation:sender:0',
        heldStart: input.heldStart ?? true,
        selfPeerId: 'receiver',
        snapshot: 'snapshot' in input
            ? input.snapshot
            : { lastContiguousSeq: 0, bufferedSeqs: [2, 3], updatedAtMs: 1_000 },
        live: (input.live ?? [recordedMessage(2, {}), recordedMessage(3, {})])
            .map((msg) => toHeldCopy(msg, input.rewrittenPriorSeqs ?? {})),
        nowMs: input.nowMs ?? 1_001,
        trackTtlMs: 60_000
    });
}

/**
 * A copy whose authority recorded `priorSeqByRecipient`: only recipients whose prior is below `seq - 1`. Its audience is
 * frozen to `recipientPeerIds`, the receiver by default, as an admission freezes a room copy.
 */
function recordedMessage(
    seq: number,
    priorSeqByRecipient: Readonly<Record<string, number>>,
    recipientPeerIds: readonly string[] = ['receiver']
): ALMessage {
    const message = orderedMessage(seq);
    return {
        ...message,
        targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds, snapshotVersion: 1 },
        ordering: { ...message.ordering, priorSeqByRecipient }
    };
}

/** Origin `sender`'s WS-leg copy of `seq`, naming the last sequence it sent the track over WS and no RTC one. */
function wsLegMessage(seq: number, carrierPriorSeq: number): ALMessage {
    const message = recordedMessage(seq, {}, ['other']);
    return { ...message, ordering: { ...message.ordering, originPriorSeqByRecipient: {}, carrierPriorSeq } };
}

/** The live slot of `msg`, held for the gap below, or rewritten to wait on the prior `rewrittenPriorSeqs` names for it. */
function toHeldCopy(msg: ALMessage, rewrittenPriorSeqs: Readonly<Record<number, number>>): ALInboundBufferedCopy {
    const seq = msg.ordering?.seq;
    if (seq === undefined) {
        throw new Error('A held copy is ordered');
    }
    const rewrittenPriorSeq = rewrittenPriorSeqs[seq];
    const status = rewrittenPriorSeq === undefined ? 'gap' : 'omitted';
    return {
        seq,
        msg,
        plan: { orderingRuntime: { status, seq, priorSeq: rewrittenPriorSeq, missingRanges: [], releasableSeqs: [] } }
    };
}

function orderedMessage(seq: number): ALMessage {
    return {
        id: { v: 4, msgId: `message-${seq}`, senderId: 'sender', ts: 1_000, traceId: 'trace-al-ordering-held-entry' },
        route: { topicId: 'chat', resourceId: 'conversation', contextId: 'room' },
        targets: { mode: 'unicast', toPeerId: 'receiver' },
        ordering: { orderingKey: 'conversation', epoch: 0, seq },
        payload: { typeId: 'text', resource: '"hello"' }
    };
}
