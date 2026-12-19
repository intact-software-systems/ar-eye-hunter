import { describe, expect, it } from 'vitest';

import '../../../../setup-browser-indexeddb.ts';
import { runInboundWorkDueNow } from '../../inbound-runtime-test-fixture.ts';
import { admit, createNoticePage, runUntil, setPageTime, useNoticePageClock } from './notice-pages.ts';
import { STORAGES, toNewGapNacks, type AdmissionStoreOverrides } from './session-look-pages.ts';

// Cases carried from #1185's session tests (D1109): each gap keeps the give-up it opened with, 7 s at a stretch of 1,
// whichever gap below it fills or ends first.
useNoticePageClock();

describe('a session with several gaps open', () => {
    // #1185 gap-timers: 4's gap opens at 0.98 s and ends at 7.98 s; 4 arrives at 7.48 s, past the 7 s of the gap below.
    it.each(STORAGES)('on %s, delivers a 4 that arrives 6.5 s after its gap opened, once a late 2 filled the gap below', async (storage) => {
        const { page, heard } = createNoticePage(`deadlines-late-fourth-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2 });
        await runUntil(page, 750);
        setPageTime(page, 980);
        await admit(page, { seq: 5, priorSeq: 4 });
        await admit(page, { seq: 2, priorSeq: 1 });
        await runUntil(page, 7_480, 500);
        await admit(page, { seq: 4, priorSeq: 3 });
        await runUntil(page, 14_000, 1_000);

        expect(heard).toEqual([1, 2, 3, 4, 5]);
    });

    it.each(STORAGES)('on %s, gives the 4 up 7 s after its gap opened, not at the filled lower gap\'s give-up', async (storage) => {
        const { page, heard } = createNoticePage(`deadlines-fourth-given-up-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2 });
        await runUntil(page, 750);
        setPageTime(page, 980);
        await admit(page, { seq: 5, priorSeq: 4 });
        await admit(page, { seq: 2, priorSeq: 1 });
        await runUntil(page, 6_980, 1_000);
        await runUntil(page, 7_730);

        expect(heard).toEqual([1, 2, 3]);

        await runUntil(page, 8_230);

        expect(heard).toEqual([1, 2, 3, 'gave-up 4-4', 5]);
    });

    // 2's gap opens at 0 s and ends at 7 s; 4 to 9 open at 4 s and end at 11 s. 7 splits the higher gap at 4.5 s, and
    // both parts keep its 11 s, not the 7 s of the gap below.
    it.each(STORAGES)('on %s, gives up the parts of a split higher gap at that gap\'s own deadline', async (storage) => {
        const { page, heard } = createNoticePage(`deadlines-split-higher-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2 });
        await runUntil(page, 4_000, 1_000);
        await admit(page, { seq: 10, priorSeq: 9 });
        setPageTime(page, 4_500);
        await admit(page, { seq: 7, priorSeq: 6 });
        await runUntil(page, 10_500, 500);

        expect(heard).toEqual([1, 'gave-up 2-2', 3]);

        await runUntil(page, 15_000, 1_000);

        expect(heard).toEqual([1, 'gave-up 2-2', 3, 'gave-up 4-6', 7, 'gave-up 8-9', 10]);
    });

    // #1185 gap-timers: lost sends, each arriving 600 ms after its own time, 500 ms after the next send opened its gap,
    // open, split and fill gaps that overlap in time: adjacent losses, gaps open at once and a loss at the tail. Every gap
    // fills before its first renewal, so each asks only with the request 1 that each send arriving above it reports, never
    // twice. Each 100 ms tick runs the due work once, before the tick's copies arrive, so a renewal due at the tick a copy
    // fills its gap is still sent. On IndexedDB, whose every run of the work costs about 15 ms, 20 sends carry each of
    // those cases once; in memory, 60 sends carry them nine times over six seconds.
    it.each(
        [
            { storage: 'memory', sends: 60, lost: [3, 4, 9, 15, 16, 17, 22, 30, 31, 38, 44, 45, 51, 57, 58] },
            { storage: 'indexeddb', sends: 20, lost: [3, 4, 9, 14, 15, 16, 18] }
        ] as const
    )('on $storage, asks for each lost copy once when every one arrives within a second', async ({ storage, sends, lost: lostSeqs }) => {
        const { page, heard } = createNoticePage(`deadlines-late-within-second-${storage}`, storage);
        const lost = new Set<number>(lostSeqs);
        const arrived = new Set<number>();
        const reports: number[] = [];
        for (let seq = 1; seq <= sends + 6; seq += 1) {
            await runInboundWorkDueNow(page);
            if (seq <= sends && !lost.has(seq)) {
                await admit(page, { seq, priorSeq: seq - 1 });
                arrived.add(seq);
                if (Array.from({ length: seq - 1 }, (_, index) => index + 1).some((below) => !arrived.has(below))) {
                    reports.push(1);
                }
            }
            if (lost.has(seq - 6)) {
                await admit(page, { seq: seq - 6, priorSeq: seq - 7 });
                arrived.add(seq - 6);
            }
            setPageTime(page, seq * 100);
        }
        // Past the last gap's give-up, at most 10.5 s after it opened.
        await runUntil(page, sends * 100 + 12_000, 1_000);

        expect(heard).toEqual(Array.from({ length: sends }, (_, index) => index + 1));
        expect(toNewGapNacks(page, 0, 0).map((ask) => ask.number)).toEqual(reports);
    });

    // #1185 skip-rule: the look at 2's give-up read the record before 2 was admitted; it must not end 4's gap, which
    // opened at 5 s, at 2's give-up.
    it.each(STORAGES)('on %s, keeps the second gap open when the first one\'s copy overtakes the look at its give-up', async (storage) => {
        const look = holdNextRead();
        const { page, heard } = createNoticePage(`deadlines-overtaken-look-${storage}`, storage, { overrides: look.overrides });
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2 });
        await runUntil(page, 5_000, 1_000);
        await admit(page, { seq: 5, priorSeq: 4 });
        await runUntil(page, 6_000);
        setPageTime(page, 7_000);
        look.arm();
        const looked = runInboundWorkDueNow(page);
        await Promise.race([look.taken, looked]);
        await admit(page, { seq: 2, priorSeq: 1 });
        look.release();
        await looked;
        await admit(page, { seq: 4, priorSeq: 3 });
        await runUntil(page, 14_000, 1_000);

        expect(look.held).toBe(true);
        expect(heard).toEqual([1, 2, 3, 4, 5]);
    });
});

describe('a session whose start is given up, with a later gap open', () => {
    // #1185 skip-rule: the start's gap ends at 7 s past the expired 2; the gap at 3, opened at 4 s, ends at 11 s.
    it.each(STORAGES)('on %s, gives up the later gap at its own deadline after the start is told', async (storage) => {
        const { page, heard } = createNoticePage(`deadlines-start-then-gap-${storage}`, storage);
        await admit(page, { seq: 2, priorSeq: 1, ttlMs: 2_000 });
        await runUntil(page, 4_000, 1_000);
        await admit(page, { seq: 4, priorSeq: 3 });
        await runUntil(page, 10_750, 250);

        expect(heard).toEqual(['started-here 1-1', 'held-message-expired 2-2']);

        await runUntil(page, 13_000, 1_000);

        expect(heard).toEqual(['started-here 1-1', 'held-message-expired 2-2', 'gave-up 3-3', 4]);
    });
});

interface HeldRead {
    readonly overrides: AdmissionStoreOverrides;
    /** Whether a read was held. */
    readonly held: boolean;
    /** Settles once the armed read has read the track and waits for `release`. */
    readonly taken: Promise<void>;
    arm(): void;
    release(): void;
}

/** The first track read after `arm` reads the track, then waits for `release` before its look computes. */
function holdNextRead(): HeldRead {
    const taken = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    const state = { armed: false, held: false };
    return {
        overrides: {
            readOrderingTrack: async (read, input) => {
                const track = await read(input);
                if (state.armed) {
                    state.armed = false;
                    state.held = true;
                    taken.resolve();
                    await released.promise;
                }
                return track;
            }
        },
        get held() {
            return state.held;
        },
        taken: taken.promise,
        arm: () => {
            state.armed = true;
        },
        release: () => released.resolve()
    };
}
