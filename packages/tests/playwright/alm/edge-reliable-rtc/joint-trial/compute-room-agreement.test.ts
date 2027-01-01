import { describe, expect, it } from 'vitest';

import {
    computeRoomAgreement,
    computeRoomSharing,
    toCoursePairs,
    toRoomCourse
} from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/compute-room-agreement.ts';
import { createTrialParticipant, createTrialRun, TRIAL_STARTED_AT_MS } from '../edge-trial-run-fixture.ts';

interface Page {
    readonly joined?: number;
    readonly left?: number;
    /** Each copy of a message: when after the start, and to whom. */
    readonly copies?: readonly (readonly [afterMs: number, to: string])[];
}

/** The pages' sessions differ from way to way, and their names do not. */
function toCourse(way: string, pages: Readonly<Record<string, Page>>) {
    return toRoomCourse(
        createTrialRun(
            Object.entries(pages).map(([name, { joined, left, copies = [] }]) =>
                createTrialParticipant(`${way}-${name}`, {
                    name,
                    ...(joined !== undefined && { joinedAtMs: TRIAL_STARTED_AT_MS + joined }),
                    leftAtMs: left === undefined ? undefined : TRIAL_STARTED_AT_MS + left,
                    framesSent: copies.map(([afterMs, to]) => ({
                        frameId: 'f',
                        keys: ['p1-1'],
                        toSessionId: `${way}-${to}`,
                        atMs: TRIAL_STARTED_AT_MS + afterMs,
                        unsentBytes: 0
                    }))
                })
            )
        ),
        way
    );
}

describe('how far two ways shared the room of a round', () => {
    it('counts a page as the same leaver or joiner when it went or came at about the same moment', () => {
        const agreement = computeRoomAgreement(
            toCourse('T', { p1: {}, p2: { left: 13_000 }, p3: { left: 26_000 }, p8: { joined: 7_000 }, p9: { joined: 20_000 } }),
            toCourse('EB', { p1: {}, p2: { left: 13_400 }, p4: { left: 26_000 }, p8: { joined: 7_100 }, p9: { joined: 24_000 } })
        );

        expect(agreement).toMatchObject({
            ways: ['T', 'EB'],
            leavers: { inBoth: 1, inEither: 3, mostApartMs: 400 },
            joiners: { inBoth: 1, inEither: 2, mostApartMs: 4_000 },
            hasSamePlayers: false
        });
    });

    it('shares a link only in the stretch in which both rooms used it, whichever end sent', () => {
        const agreement = computeRoomAgreement(
            toCourse('T', { p1: { copies: [[100, 'p2'], [200, 'p2'], [6_000, 'p2']] }, p2: {}, p3: {} }),
            toCourse('EB', { p1: {}, p2: { copies: [[4_900, 'p1'], [6_000, 'p3']] }, p3: {} })
        );

        expect(agreement.sharedLinkTime).toBeCloseTo(1 / 3);
    });

    it('holds for two ways when nine of ten rounds had the same players and the median round four fifths of the link time', () => {
        const [leavers, joiners] = [{ inBoth: 1, inEither: 1, mostApartMs: 0 }, { inBoth: 0, inEither: 0, mostApartMs: undefined }];
        const toSharing = (roundsWithOthers: number, sharedLinkTime: number) =>
            computeRoomSharing(Array.from({ length: 10 }, (_, index) => ({
                ways: ['EB', 'T'],
                leavers,
                joiners,
                hasSamePlayers: index >= roundsWithOthers,
                sharedLinkTime: index < 4 ? 0.1 : sharedLinkTime
            })));

        expect(toSharing(1, 0.8)).toEqual({ ways: ['EB', 'T'], rounds: 10, roundsWithSamePlayers: 9, medianSharedLinkTime: 0.8, sharesTheRoom: true });
        expect(toSharing(2, 0.8).sharesTheRoom).toBe(false);
        expect(toSharing(0, 0.79).sharesTheRoom).toBe(false);
    });

    it('compares two ways only within one room, though another has the same rounds', () => {
        const toOne = (room: string, way: string, round: number) => ({ ...toCourse(way, {}), room, round });
        const pairs = toCoursePairs([
            toOne('out/poor', 'T', 65_000),
            toOne('out/poor-alone', 'T', 65_000),
            toOne('out/poor-alone', 'EB', 65_001),
            toOne('out/poor-alone', 'EB', 65_000),
            toOne('out/poor', 'O', 65_000)
        ]);

        expect(pairs.map((pair) => pair.map(({ room, way, round }) => `${room} ${way} ${round}`))).toEqual([
            ['out/poor O 65000', 'out/poor T 65000'],
            ['out/poor-alone EB 65000', 'out/poor-alone T 65000']
        ]);
    });
});
