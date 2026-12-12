import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALPeerControlMessage } from '@shared/al-contracts/al-control.ts';
import { AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER } from '@shared/al-contracts/al-message-resource-limits.ts';

import { createLossyLink } from './lost-repair-frame-link.ts';
import type { WsClientCarrierStoreKind } from './outbound-runtime-test-fixture.ts';

const STORE_KINDS: readonly WsClientCarrierStoreKind[] = ['memory', 'indexeddb'];
/** One missing first frame and the twenty frames that arrive behind it. */
const LATER_FRAMES_BEHIND_A_GAP = Array.from({ length: 21 }, (_unused, index) => `frame-${index + 1}`);

describe('a WS client\'s ordered stream through a link that loses a repair frame', () => {
    // Breaks when the receiver reports a gap only when a later frame arrives: once the stream has ended, nothing
    // arrives to reveal it again, and the sender has no new request to answer with a frame.
    it.each(STORE_KINDS)(
        'on %s, delivers the whole ack-none stream when the link drops a first frame and its first repair frame',
        async (store) => {
            const link = createLossyLink(store, { drop: (frame) => frame.seq === 1 && frame.copy <= 2 });
            await link.send(['first', 'second', 'third'], 'none');
            await link.advanceTo(999);
            expect(link.delivered).toEqual([]);
            expect(link.framesOf(1)).toBe(2);
            await link.advanceTo(1_100);
            expect(link.delivered).toEqual(['first', 'second', 'third']);
            expect(link.framesOf(1)).toBe(3);
            await link.advanceTo(29_000);
            expect(link.framesOf(1)).toBe(3);
            expect(link.delivered).toEqual(['first', 'second', 'third']);
        }
    );

    it.each(STORE_KINDS)('on %s, recovers a lost last frame of a receipted stream by its first-hop wait', async (store) => {
        const link = createLossyLink(store, { drop: (frame) => frame.seq === 3 && frame.copy === 1 });
        await link.send(['first', 'second', 'third'], 'receiver');
        await link.advanceTo(1_999);
        expect(link.delivered).toEqual(['first', 'second']);
        expect(link.framesOf(3)).toBe(1);
        await link.advanceTo(2_100);
        expect(link.framesOf(3)).toBe(2);
        expect(link.delivered).toEqual(['first', 'second', 'third']);
    });

    // Breaks when every frame that arrives behind a standing gap reports it again (T25): the reports buy no frame, and
    // the sender spends its batches admitting them. The gap is reported once, by its NACK alone (D1101).
    it.each(STORE_KINDS)('on %s, reports a gap once, by one NACK, however many frames follow it', async (store) => {
        const link = createLossyLink(store, { drop: (frame) => frame.seq === 1 && frame.copy === 1 });
        await link.send(LATER_FRAMES_BEHIND_A_GAP, 'none');
        await link.advanceTo(29_000);
        expect(link.delivered).toEqual(LATER_FRAMES_BEHIND_A_GAP);
        expect(link.framesOf(1)).toBe(2);
        expect(toGapReports(link.controls)).toEqual([['nack', 1]]);
        expect(link.committedControls).toBe(1);
    });

    // Breaks when a withheld report leaves a lost first report unanswered: the renewal asks again a second after the gap.
    it.each(STORE_KINDS)(
        'on %s, answers a gap whose one report was lost through its renewal, a second after the gap',
        async (store) => {
            const link = createLossyLink(store, {
                drop: (frame) => frame.seq === 1 && frame.copy === 1,
                dropControl: (index) => index === 0
            });
            await link.send(LATER_FRAMES_BEHIND_A_GAP, 'none');
            await link.advanceTo(999);
            expect(link.delivered).toEqual([]);
            expect(link.framesOf(1)).toBe(1);
            await link.advanceTo(1_000);
            expect(link.delivered).toEqual(LATER_FRAMES_BEHIND_A_GAP);
            expect(link.framesOf(1)).toBe(2);
            expect(toGapReports(link.controls)).toEqual([['nack', 1], ['nack', 2]]);
            await link.advanceTo(29_000);
            expect(link.framesOf(1)).toBe(2);
            expect(toGapReports(link.controls)).toEqual([['nack', 1], ['nack', 2]]);
        }
    );

    // A limit the design accepts: no receipt waits on the send, and no later frame reveals the gap. A fix turns this red.
    it.each(STORE_KINDS)(
        'on %s, does not recover a lost last frame under ack none: nothing reveals the gap (the stated limit)',
        async (store) => {
            const link = createLossyLink(store, { drop: (frame) => frame.seq === 3 && frame.copy === 1 });
            await link.send(['first', 'second', 'third'], 'none');
            await link.advanceTo(29_000);
            expect(link.delivered).toEqual(['first', 'second']);
            expect(link.framesOf(3)).toBe(1);
            expect(link.controls).toEqual([]);
            expect(await link.readNextDueAtMs()).toBeUndefined();
        }
    );

    // The link hands the repair frame over at the instant the renewal runs, after it, so the renewal is answered with a
    // frame of its own: that frame is the one stray copy, and the timer it armed finds nothing missing and ends.
    it.each(STORE_KINDS)(
        'on %s, a renewal that races the repair frame closing the gap costs at most one stray frame',
        async (store) => {
            const link = createLossyLink(store, {
                drop: (frame) => frame.seq === 1 && frame.copy === 1,
                holdUntilMs: (frame) => frame.seq === 1 && frame.copy === 2 ? 1_000 : undefined
            });
            await link.send(['first', 'second', 'third'], 'none');
            await link.advanceTo(999);
            expect(link.delivered).toEqual([]);
            expect(link.framesOf(1)).toBe(2);
            await link.advanceTo(3_100);
            expect(link.delivered).toEqual(['first', 'second', 'third']);
            expect(link.framesOf(1)).toBe(3);
            expect(countRenewals(link.controls)).toBe(1);
            await link.advanceTo(29_000);
            expect(link.framesOf(1)).toBe(3);
            expect(countRenewals(link.controls)).toBe(1);
            expect((await link.readPendingReceiverWork()).map((effect) => effect.payload.kind)).not.toContain('renew-gap');
        }
    );
});

/** How many gap requests the receiver sent again, of either control type, under any number of a renewal. */
function countRenewals(controls: readonly ALMessage[]): number {
    return controls.filter((message) => {
        const control = decodeALPeerControlMessage(message).right;
        const number = control?.type === 'nack' || control?.type === 'repair' ? control.payload.gapRequestNumber : undefined;
        return number !== undefined && number >= AL_FIRST_GAP_RENEWAL_REQUEST_NUMBER;
    }).length;
}

/** Each gap request the receiver sent, as its control type and request number, in send order. */
function toGapReports(controls: readonly ALMessage[]): readonly (readonly [string, number])[] {
    return controls.flatMap((message) => {
        const control = decodeALPeerControlMessage(message).right;
        const number = control?.type === 'nack' || control?.type === 'repair' ? control.payload.gapRequestNumber : undefined;
        return control === undefined || number === undefined ? [] : [[control.type, number] as const];
    });
}
