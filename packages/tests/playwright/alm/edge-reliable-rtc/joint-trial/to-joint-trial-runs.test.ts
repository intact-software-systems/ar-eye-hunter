import { describe, expect, it } from 'vitest';

import {
    JOINT_TRIAL_ROOMS,
    JOINT_TRIAL_WAYS,
    toJointTrialRuns
} from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/to-joint-trial-runs.ts';
import { EdgeSenderStream } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/ledger/edge-sender-stream.ts';
import { toSenderPolicy } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/page/to-sender-policy.ts';
import { EDGE_TRIAL_REPAIR_OPTIONS, toEdgeTrialRepair } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/run/to-edge-trial-repair.ts';

function toRuns(roomName: string, ways: readonly typeof JOINT_TRIAL_WAYS[number][] = JOINT_TRIAL_WAYS) {
    const room = JOINT_TRIAL_ROOMS.find(({ name }) => name === roomName)!;
    return toJointTrialRuns({ room, ways, outDirectory: '/out', chromiumPath: '/chromium' });
}

describe('the runs of the joint trial', () => {
    it('has the rounds of the table, in its order', () => {
        expect(JOINT_TRIAL_ROOMS.map(({ name, firstRound }) => [name, firstRound, toRuns(name).length])).toEqual([
            ['slowed', 65_300, 80],
            ['poor', 65_000, 80],
            ['mobile-like', 65_100, 48],
            ['good-15', 65_200, 80],
            ['good-15-more', 65_220, 50],
            ['poor-alone', 65_000, 140],
            ['mobile-like-alone', 65_100, 84]
        ]);
    });

    it('turns the order by one from round to round, so each way is first and last equally often', () => {
        const runs = toRuns('poor');
        const orders = [0, 4, 8, 12, 16].map((from) => runs.slice(from, from + 4).map(({ way }) => way).join(' '));

        expect(orders).toEqual(['T O F EB', 'O F EB T', 'F EB T O', 'EB T O F', 'T O F EB']);
        expect(new Set(runs.slice(0, 4).map(({ round }) => round))).toEqual(new Set([65_000]));
    });

    it('lets T and F take turns in the further rounds, and the ways that are left where one is out', () => {
        expect(toRuns('good-15-more').slice(0, 4).map(({ way }) => way)).toEqual(['T', 'F', 'F', 'T']);
        expect(toRuns('poor', ['T', 'O', 'EB']).slice(0, 6).map(({ way }) => way)).toEqual(['EB', 'T', 'O', 'T', 'O', 'EB']);
    });

    it('gives EB its judged setting and the others the defaults', () => {
        const [today, , , ends] = toRuns('poor');

        expect(today!.options.join(' ')).toBe(
            '--arms today-fallback --first-round 65000 --condition poor --pages 7 --interval 4000 --pair-stay 31000 ' +
                '--rounds 1 --seconds 90 --drain 32 --payload 200 --degree 5 --mesh 16 --tab-and-crash --count-rows ' +
                '--churn 6500 --port 18091 --chromium /chromium --out /out/poor/T'
        );
        expect(ends!.options.join(' ')).toContain(
            '--ack-timeout 500 --min-wait 500 --max-wait 8000 --resends 1 --refused-retry 250 --hand-over 8000 ' +
                '--ack-delay 50 --confirmation-ttl 30000 --joining-counts-held on'
        );
        expect(ends!.name).toBe('poor-7p-4000ms-65000-ends-joining');
    });

    it('slows a page only in the room where nobody leaves', () => {
        expect(toRuns('slowed')[0]!.options.join(' ')).toContain('--churn 0 --slow 8 --slow-from 15 --slow-seconds 30');
        expect(toRuns('good-15')[0]!.options.join(' ')).not.toContain('--slow');
    });
});

describe('the rooms without the server\'s help', () => {
    it('are those of the finished rounds, with the ways M and M2, the two with the step, and without F', () => {
        const toRoom = (options: readonly string[]) => options.slice(0, options.indexOf('--churn') + 2).slice(2).join(' ');
        for (const [alone, finished] of [['poor-alone', 'poor'], ['mobile-like-alone', 'mobile-like']] as const) {
            expect(toRoom(toRuns(alone)[0]!.options)).toBe(toRoom(toRuns(finished)[0]!.options));
        }
        expect(toRuns('poor-alone').slice(0, 14).map(({ way }) => way).join(' ')).toBe('M2Plus EB T O OPlus M M2 EB T O OPlus M M2 M2Plus');
        expect(toRuns('mobile-like-alone', ['T', 'O', 'M2', 'EB']).slice(0, 8).map(({ way }) => way).join(' ')).toBe('T O M2 EB O M2 EB T');
    });

    it('give every way rtc alone, up to eight resends and the same last try, and observe its links', () => {
        const toOwn = ({ options }: ReturnType<typeof toRuns>[number]) =>
            [options[1], ...options.slice(options.indexOf('--churn') + 2, options.indexOf('--port'))].join(' ');

        expect(Object.fromEntries(toRuns('poor-alone').slice(0, 7).map((run) => [run.way, toOwn(run)]))).toEqual({
            T: 'today --today-receipt 2000x8 --observe',
            O: 'today --today-receipt 2000x8 --observe',
            OPlus: 'today --today-receipt 2000x8 --observe',
            M: 'today --today-receipt 2000x8 --narrow-resend today-times --observe',
            M2: 'today --today-receipt 2000x8 --narrow-resend early --narrow-ends-after 16500 --observe',
            M2Plus: 'today --today-receipt 2000x8 --narrow-resend early --narrow-ends-after 16500 --observe',
            EB: 'ends-joining --ack-timeout 500 --min-wait 500 --max-wait 8000 --resends 8 --refused-retry 250 --hand-over off ' +
                '--last-try 16500 --observe --ack-delay 50 --confirmation-ttl 30000 --joining-counts-held on'
        });
    });

    it('write where the finished rooms did not', () => {
        const [today] = toRuns('poor-alone', ['T']);

        expect([today!.directory, today!.name]).toEqual(['/out/poor-alone/T', 'poor-7p-4000ms-65000-today']);
    });

    it('let EB try at 16 s as T does, also with a timer that runs a few ms late', () => {
        const { options } = toRuns('poor-alone').find(({ way }) => way === 'EB')!;
        const readOption = (name: string) => options[options.indexOf(`--${name}`) + 1]!;
        const defaults = Object.fromEntries(Object.entries(EDGE_TRIAL_REPAIR_OPTIONS).map(([name, option]) => [name, option.default]));
        const repair = toEdgeTrialRepair({
            ...defaults as Parameters<typeof toEdgeTrialRepair>[0],
            'hand-over': readOption('hand-over'),
            'last-try': readOption('last-try')
        });
        // Waits of 8 s, the longest, as on a link whose round trips are slow.
        const sender = new EdgeSenderStream<string>(toSenderPolicy({ arm: 'ends-joining', ackTimeoutMs: 8_000, maxResends: 8, repair }));
        sender.openMessage({ payload: 'hello', audience: ['b'], ttlMs: 30_000 }, new Map(), 0);
        const triedAtMs: number[] = [];
        for (;;) {
            const atMs = sender.readEarliestDueAtMs()! + 3;
            const { resends, ends } = sender.takeDueWork(new Map(), atMs);
            if (ends.length > 0) {
                expect(ends).toMatchObject([{ state: 'failed' }]);
                break;
            }
            triedAtMs.push(...resends.map(() => atMs));
        }

        expect(triedAtMs).toEqual([8_003, 16_006]);
    });
});
