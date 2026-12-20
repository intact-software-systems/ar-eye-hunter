import { describe, expect, it } from 'vitest';

import { decodeALOrderedTrackRateLimits } from '@shared/alm/outbound/admission/sequencing/decode-al-ordered-track-rate-limits.ts';

const PATH = '$.r';

describe('decodeALOrderedTrackRateLimits', () => {
    it('decodes the rate, the burst and the room tracks', () => {
        const decoded = decodeALOrderedTrackRateLimits({ sendsPerSecond: 3, burst: 5, roomTracks: 7 }, PATH);
        expect(decoded.fold(() => undefined, (limits) => limits)).toEqual({ sendsPerSecond: 3, burst: 5, roomTracks: 7 });
    });

    it('names every field issue under its path', () => {
        const decoded = decodeALOrderedTrackRateLimits({ sendsPerSecond: 0, burst: 1.5, roomTracks: -1, maxTracks: 1 }, PATH);
        const issues = decoded.fold((left) => left, () => []);
        expect(issues.map((issue) => [issue.path, issue.code, issue.message])).toEqual([
            ['$.r.sendsPerSecond', 'invalid-sends-per-second', 'Expected a positive safe integer.'],
            ['$.r.burst', 'invalid-burst', 'Expected a positive safe integer.'],
            ['$.r.roomTracks', 'invalid-room-tracks', 'Expected a positive safe integer.'],
            ['$.r.maxTracks', 'unknown-field', 'Expected only sendsPerSecond, burst and roomTracks.']
        ]);
    });

    it('refuses a value that leaves out a field', () => {
        const issues = decodeALOrderedTrackRateLimits({ sendsPerSecond: 2 }, PATH).fold((left) => left, () => []);
        expect(issues.map((issue) => [issue.path, issue.code])).toEqual([
            ['$.r.burst', 'invalid-burst'],
            ['$.r.roomTracks', 'invalid-room-tracks']
        ]);
    });

    it('refuses a value that is not an object', () => {
        for (const value of ['fast', null, []]) {
            const issues = decodeALOrderedTrackRateLimits(value, PATH).fold((left) => left, () => []);
            expect(issues.map((issue) => [issue.path, issue.code, issue.message])).toEqual([
                [PATH, 'invalid-ordered-track-rate-limits', 'Expected an ordered track rate limits object.']
            ]);
        }
    });
});
