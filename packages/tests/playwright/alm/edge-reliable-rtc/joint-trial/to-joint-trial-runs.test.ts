import { describe, expect, it } from 'vitest';

import {
    JOINT_TRIAL_ROOMS,
    JOINT_TRIAL_WAYS,
    toJointTrialRuns,
    type JointTrialRun
} from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/to-joint-trial-runs.ts';

function toRuns(roomName: string, ways: readonly typeof JOINT_TRIAL_WAYS[number][] = JOINT_TRIAL_WAYS) {
    const room = JOINT_TRIAL_ROOMS.find(({ name }) => name === roomName)!;
    return toJointTrialRuns({ room, ways, outDirectory: '/out', chromiumPath: '/chromium' });
}

describe('the runs of the third test', () => {
    it('have the rounds of the plan, in its order, each way once in each', () => {
        expect(JOINT_TRIAL_ROOMS.map(({ name, firstRound, rounds }) => [name, firstRound, rounds, toRuns(name).length])).toEqual([
            ['poor-alone', 66_000, 60, 240],
            ['mobile-like-alone', 66_100, 12, 48],
            ['poor', 66_200, 20, 80],
            ['mobile-like', 66_300, 12, 48],
            ['slowed', 66_400, 20, 80]
        ]);
    });

    it('turn the order by one from round to round, so each way is first and last equally often', () => {
        const runs = toRuns('poor-alone');
        const orders = [0, 4, 8, 12].map((from) => runs.slice(from, from + 4).map(({ way }) => way).join(' '));

        expect(orders).toEqual(['T OPlus M2Plus Edge', 'OPlus M2Plus Edge T', 'M2Plus Edge T OPlus', 'Edge T OPlus M2Plus']);
        expect(toRuns('poor', ['T', 'Edge']).slice(0, 4).map(({ way }) => way)).toEqual(['T', 'Edge', 'Edge', 'T']);
    });

    it('give every way one room, whether it has the server or not', () => {
        const [today] = toRuns('poor-alone');

        expect([today!.directory, today!.name]).toEqual(['/out/poor-alone/T', 'poor-7p-4000ms-66000-today']);
        expect(today!.options.join(' ')).toBe(
            '--arms today --first-round 66000 --condition poor --pages 7 --interval 4000 --pair-stay 31000 ' +
                '--rounds 1 --seconds 90 --drain 32 --payload 200 --degree 5 --mesh 16 --tab-and-crash --count-rows --churn 6500 ' +
                '--today-receipt 2000x8 --observe --port 18091 --chromium /chromium --out /out/poor-alone/T'
        );
    });

    it('let every way without the server try until about 16.5 s after its first copy, and observe its links', () => {
        const toSetting = (way: string, name = 'poor-alone') => {
            const { options } = toRuns(name).find((run) => run.way === way)!;
            return options.slice(options.indexOf('--churn') + 2, options.indexOf('--port')).join(' ');
        };

        expect(Object.fromEntries(JOINT_TRIAL_WAYS.map((way) => [way, toSetting(way)]))).toEqual({
            T: '--today-receipt 2000x8 --observe',
            OPlus: '--today-receipt 2000x8 --observe',
            M2Plus: '--today-receipt 2000x8 --narrow-ends-after 16500 --observe',
            Edge: '--today-receipt 2750x5 --observe'
        });
        expect(toRuns('mobile-like-alone').slice(0, 4).map(({ options }) => options[1])).toEqual(['today', 'today', 'today', 'edge-delivery']);
        expect(Object.fromEntries(JOINT_TRIAL_WAYS.map((way) => [way, toSetting(way, 'poor')]))).toEqual({
            T: '',
            OPlus: '',
            M2Plus: '--narrow-ends-after 8000',
            Edge: ''
        });
        expect(new Set(toRuns('poor').map(({ way, options }) => `${way} ${options[1]}`))).toEqual(
            new Set(['T today-fallback', 'OPlus today-fallback', 'M2Plus today-fallback', 'Edge edge-delivery-fallback'])
        );
    });

    it('slow a page where nobody leaves and the server reads the oldest first, and nowhere else', () => {
        expect(toRuns('slowed')[0]!.options.join(' ')).toContain('--churn 0 --slow 8 --slow-from 15 --slow-seconds 30');
        expect(JOINT_TRIAL_ROOMS.filter(({ name }) => toRuns(name)[0]!.readsOldestFirst).map(({ name }) => name)).toEqual(['slowed']);
        expect(toRuns('poor')[0]!.options.join(' ')).not.toContain('--slow');
    });
});
