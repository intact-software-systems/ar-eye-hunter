import { describe, expect, it } from 'vitest';

import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import {
    decodeALOutboundDroppedPositionKey,
    toALOutboundDroppedPositionKey,
    toALOutboundDroppedPositionTrackPrefix,
    toALOutboundSentPositionKey
} from '@shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts';
import {
    decodeALOutboundDroppedPositionRow,
    resolveALOutboundDroppedPriorSeq,
    toALOutboundDroppedPositions
} from '@shared/alm/outbound/admission/sequencing/al-outbound-dropped-positions.ts';

const NAMESPACE = 'session-heads';
const TRACK_KEY = 'chat:a:0';

describe('the dropped-position row key', () => {
    it('names one recipient at one sequence of one track, apart from its sent position', () => {
        const key = toALOutboundDroppedPositionKey(NAMESPACE, { trackKey: TRACK_KEY, recipientPeerId: 'd', seq: 2 });

        expect(key).toBe(`session-heads:dropped-position:["${TRACK_KEY}","d",2]`);
        expect(key).not.toBe(toALOutboundSentPositionKey(NAMESPACE, TRACK_KEY, 'd'));
        expect(decodeALOutboundDroppedPositionKey(NAMESPACE, TRACK_KEY, key)).toEqual({ trackKey: TRACK_KEY, recipientPeerId: 'd', seq: 2 });
    });

    it('lists every key of one track and none of a track sharing its prefix', () => {
        const prefix = toALOutboundDroppedPositionTrackPrefix(NAMESPACE, 'chat:a:1');

        expect(toALOutboundDroppedPositionKey(NAMESPACE, { trackKey: 'chat:a:1', recipientPeerId: 'd', seq: 2 }).startsWith(prefix)).toBe(true);
        expect(toALOutboundDroppedPositionKey(NAMESPACE, { trackKey: 'chat:a:10', recipientPeerId: 'd', seq: 2 }).startsWith(prefix)).toBe(false);
    });

    it('decodes no key of another family, track or shape', () => {
        expect(decodeALOutboundDroppedPositionKey(NAMESPACE, TRACK_KEY, toALOutboundSentPositionKey(NAMESPACE, TRACK_KEY, 'd')))
            .toBeUndefined();
        expect(decodeALOutboundDroppedPositionKey(NAMESPACE, TRACK_KEY, `session-heads:dropped-position:["${TRACK_KEY}","d"]`))
            .toBeUndefined();
        expect(decodeALOutboundDroppedPositionKey(NAMESPACE, TRACK_KEY, `session-heads:dropped-position:["${TRACK_KEY}","d","2"]`))
            .toBeUndefined();
    });
});

describe('the dropped-position row', () => {
    it('holds a prior of 0 for a recipient the sequence stated was sent nothing before', () => {
        expect(decodeALOutboundDroppedPositionRow({ priorSeq: 0 })).toEqual({ priorSeq: 0 });
        expect(() => decodeALOutboundDroppedPositionRow({ priorSeq: -1 })).toThrow();
        expect(() => decodeALOutboundDroppedPositionRow({ seq: 1 })).toThrow();
    });

    it('refuses a listed row whose key names no recipient, or whose prior is not below its sequence', () => {
        const rowAt = (seq: number, priorSeq: number) => ({
            key: toALOutboundDroppedPositionKey(NAMESPACE, { trackKey: TRACK_KEY, recipientPeerId: 'd', seq }),
            value: { priorSeq }
        });

        expect(() => toALOutboundDroppedPositions(NAMESPACE, TRACK_KEY, [rowAt(2, 2)])).toThrow(ALAdmissionCorruptionError);
        expect(() => toALOutboundDroppedPositions(NAMESPACE, TRACK_KEY, [{ key: 'other', value: { priorSeq: 1 } }]))
            .toThrow(ALAdmissionCorruptionError);
    });
});

describe('the last sequence a recipient was really sent', () => {
    const dropped = toALOutboundDroppedPositions(NAMESPACE, TRACK_KEY, [
        { key: toALOutboundDroppedPositionKey(NAMESPACE, { trackKey: TRACK_KEY, recipientPeerId: 'd', seq: 3 }), value: { priorSeq: 2 } },
        { key: toALOutboundDroppedPositionKey(NAMESPACE, { trackKey: TRACK_KEY, recipientPeerId: 'd', seq: 2 }), value: { priorSeq: 1 } },
        { key: toALOutboundDroppedPositionKey(NAMESPACE, { trackKey: TRACK_KEY, recipientPeerId: 'c', seq: 2 }), value: { priorSeq: 0 } }
    ]);

    it('reads each dropped sequence down to the first one the recipient was sent', () => {
        expect(resolveALOutboundDroppedPriorSeq(dropped, 'd', 3)).toBe(1);
        expect(resolveALOutboundDroppedPriorSeq(dropped, 'c', 2)).toBe(0);
    });

    it('ends whatever the notes hold: it steps only down, so at most once per note the recipient has', () => {
        // Built by hand past the list decoder, which refuses a prior at or above its sequence: a cycle of 2 and 3.
        const cyclic = { d: new Map([[3, 2], [2, 3]]) };

        expect(resolveALOutboundDroppedPriorSeq(cyclic, 'd', 3)).toBe(2);
        expect(resolveALOutboundDroppedPriorSeq({ d: new Map([[2, 2]]) }, 'd', 2)).toBe(2);
    });

    it('reads a recorded sequence no report dropped as sent, as it does every recipient no report named', () => {
        expect(resolveALOutboundDroppedPriorSeq(dropped, 'd', 4)).toBe(4);
        expect(resolveALOutboundDroppedPriorSeq(dropped, 'b', 3)).toBe(3);
    });
});
