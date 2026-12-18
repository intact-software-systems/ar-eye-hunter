import { describe, expect, it } from 'vitest';

import type { ALSessionConversation, ALSessionNotice } from '@shared/alm/inbound/session-conversation/al-session-conversation.ts';
import { computeALSessionTelling } from '@shared/alm/inbound/session-conversation/compute-al-session-telling.ts';

const NOW_MS = 100_000;

function toNotice(seq: number): ALSessionNotice {
    return {
        fromSeq: seq,
        throughSeq: seq,
        reason: 'held-message-expired',
        carrier: 'ws',
        message: { senderId: 'sender', msgId: `copy-${seq}` },
        telling: null
    };
}

/** A record at position 9 that stored 8 and 9 and holds the notice of 9. */
function toConversation(arrivedSeqs: readonly number[]): ALSessionConversation {
    return {
        orderingKey: 'chat',
        senderId: 'sender',
        epoch: 0,
        lastContiguousSeq: 9,
        bufferedSeqs: [],
        updatedAtMs: 0,
        gaps: [],
        arrived: arrivedSeqs.map((seq) => ({
            seq,
            expiresAtMs: NOW_MS - 1,
            deliverableUntilMs: NOW_MS - 1,
            message: { senderId: 'sender', msgId: `copy-${seq}` }
        })),
        notices: [toNotice(9)]
    };
}

describe('the telling of a session conversation\'s notices', () => {
    it('tells the first notice once every copy below it was delivered or told', () => {
        const telling = computeALSessionTelling({
            conversation: toConversation([]),
            completedThrough: 8,
            buffered: [],
            workerId: 'lane',
            nowMs: NOW_MS
        });

        expect(telling).toEqual({ kind: 'tell', notices: [toNotice(9)] });
    });

    it('waits while a delivery below the notice is owed', () => {
        const telling = computeALSessionTelling({
            conversation: toConversation([8]),
            completedThrough: 7,
            buffered: [{ seq: 8, delivery: { effectId: 'release-8', untilMs: NOW_MS + 60_000 } }],
            workerId: 'lane',
            nowMs: NOW_MS
        });

        expect(telling).toEqual({ kind: 'waiting' });
    });

    // The gap rule sweep's pages seed 2: 8's released slot expired while the app was away; 9's notice was told and the
    // progress moved past 8, which no notice told.
    it('waits while a stored copy below the notice is neither delivered nor told, though its slot is gone', () => {
        const telling = computeALSessionTelling({
            conversation: toConversation([8]),
            completedThrough: 7,
            buffered: [],
            workerId: 'lane',
            nowMs: NOW_MS
        });

        expect(telling).toEqual({ kind: 'waiting' });
    });

    // Item 5: a lane that claimed the notice and is gone (its page closed) holds it only until its claim ends.
    it.each([
        { nowMs: NOW_MS + 4_999, telling: { kind: 'claimed', untilMs: NOW_MS + 5_000 } },
        { nowMs: NOW_MS + 5_000, telling: { kind: 'tell', notices: [{ ...toNotice(9), telling: { workerId: 'gone', untilMs: NOW_MS + 5_000 } }] } }
    ])('leaves a notice another lane claimed until $telling.kind at $nowMs', ({ nowMs, telling }) => {
        const conversation = toConversation([]);
        const claimed = { ...conversation, notices: [{ ...toNotice(9), telling: { workerId: 'gone', untilMs: NOW_MS + 5_000 } }] };

        expect(computeALSessionTelling({ conversation: claimed, completedThrough: 8, buffered: [], workerId: 'lane', nowMs })).toEqual(telling);
    });
});
