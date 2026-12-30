import { describe, expect, it } from 'vitest';

import { parsePlayArguments } from '../../../../tests/playwright/fifty-players/play-arguments.ts';

describe('parsePlayArguments', () => {
    it('plays 50 players on this machine alone when nothing is asked', () => {
        expect(parsePlayArguments([])).toEqual({
            kind: 'play',
            plan: { target: 'local', players: 50, playSeconds: 600, shownWithinMs: 15_000, longestPauseMs: 60_000 },
            machine: 1,
            machineCount: 1,
            startAtEpochMs: null
        });
    });

    it('takes a place among several machines, which all start at the same time', () => {
        expect(parsePlayArguments(['--machine', '2/7', '--start-at', '2027-01-31T18:00:00Z', '--players', '16']))
            .toMatchObject({
                plan: { players: 16 },
                machine: 2,
                machineCount: 7,
                startAtEpochMs: Date.UTC(2027, 0, 31, 18)
            });
        expect(() => parsePlayArguments(['--machine', '2/7'])).toThrow('--start-at');
    });

    it.each(['1/3/4', '2', '/2'])('refuses the machine %s', (place) => {
        expect(() => parsePlayArguments(['--machine', place, '--start-at', '2027-01-31T18:00:00Z'])).toThrow('2/16');
    });

    it('refuses the deployed games unless the maintainer approved this run', () => {
        expect(() => parsePlayArguments(['--target', 'live'])).toThrow('--maintainer-approved-live-run');
        expect(parsePlayArguments(['--target', 'live', '--maintainer-approved-live-run']))
            .toMatchObject({ plan: { target: 'live', players: 50 } });
    });

    it('refuses more live players than the approved 50, and more than half an hour of any play', () => {
        const live = ['--target', 'live', '--maintainer-approved-live-run'];
        expect(() => parsePlayArguments([...live, '--players', '52'])).toThrow('at most 50');
        expect(parsePlayArguments(['--players', '52'])).toMatchObject({ plan: { players: 52 } });
        expect(() => parsePlayArguments(['--play-seconds', '1801'])).toThrow('at most 1800');
    });

    it('merges the machine files on request', () => {
        expect(parsePlayArguments(['--merge'])).toEqual({ kind: 'merge' });
    });

    it.each([
        ['--target', 'staging'],
        ['--play-seconds', '0'],
        ['--play-seconds', 'long'],
        ['--start-at', 'soon'],
        ['--start-at', '2027-01-31T18:00:00'],
        ['--unknown', '1']
    ])('refuses %s %s', (name, value) => {
        expect(() => parsePlayArguments([name, value])).toThrow();
    });
});
