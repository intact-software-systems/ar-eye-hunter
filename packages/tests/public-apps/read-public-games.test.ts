import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    expect,
    it,
    onTestFinished
} from 'vitest';

import { readPublicApps } from '../../../scripts/public-apps/read-public-apps.ts';
import { readPublicGames } from '../../../scripts/public-apps/read-public-games.ts';

const apps = readPublicApps(['rallar-table', 'relic-hunters-v1', 'ar-eye-hunter-v1']);

it('suspends selected launches without dropping descriptions', () => {
    const directory = mkdtempSync(join(tmpdir(), 'arena-'));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    const games = readPublicGames({ directory, apps, unavailable: ['rallar-table', 'relic-hunters-v1'], withdrawn: [] });
    expect(games.map((game) => [game.title, game.href])).toEqual([
        ['Checkers', undefined],
        ['Relic Hunters', undefined],
        ['AR Eye Hunter', 'https://ar-eye-hunter.intact-software-systems.workers.dev/'],
        ['Hearts', undefined],
        ['Trivia', undefined]
    ]);
});

it('keeps game IDs scoped to their owners without launch actions even with no suspended destinations', () => {
    const directory = mkdtempSync(join(tmpdir(), 'arena-'));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    const games = readPublicGames({ directory, apps, unavailable: [], withdrawn: [] });
    for (const file of ['hearts.webp', 'trivia.webp']) {
        expect(readFileSync(join(directory, file)).toString('ascii', 8, 12)).toBe('WEBP');
    }
    expect(games.find((game) => game.gameKey === 'rallar-cards/hearts')).toEqual({
        title: 'Hearts',
        artwork: '/hearts.webp',
        app: 'Rallar Cards',
        gameKey: 'rallar-cards/hearts',
        description: expect.stringMatching(/Maximum 4 players.*lowest score/)
    });
    expect(games.find((game) => game.gameKey === 'rallar-party/trivia')).toEqual({
        title: 'Trivia',
        artwork: '/trivia.webp',
        app: 'Rallar Party',
        gameKey: 'rallar-party/trivia',
        description: expect.stringMatching(/Maximum 6 players.*correct answer/)
    });
});

it('keeps the game order independent of deployment order and omits withdrawn descriptions', () => {
    const directory = mkdtempSync(join(tmpdir(), 'arena-'));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    const games = readPublicGames({
        directory,
        apps: apps.toReversed(),
        unavailable: [],
        withdrawn: ['rallar-cards', 'rallar-party']
    });
    expect(games.map((game) => game.title)).toEqual(['Checkers', 'Relic Hunters', 'AR Eye Hunter']);
});
