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

it('keeps game IDs scoped to their owners without launch actions', () => {
    const directory = mkdtempSync(join(tmpdir(), 'arena-'));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    const games = readPublicGames({ directory, apps });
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
    expect(games.find((game) => game.gameKey === 'rallar-party/beacon-dash')).toEqual({
        title: 'Beacon Dash',
        artwork: '/beacon-dash.svg',
        app: 'Rallar Party',
        gameKey: 'rallar-party/beacon-dash',
        description: expect.stringMatching(/Maximum 6 players.*typing/)
    });
    expect(games.find((game) => game.gameKey === 'rallar-party/trivia')).toEqual({
        title: 'Trivia',
        artwork: '/trivia.webp',
        app: 'Rallar Party',
        gameKey: 'rallar-party/trivia',
        description: expect.stringMatching(/Maximum 6 players.*correct answer/)
    });
});

it('keeps the game order independent of deployment order', () => {
    const directory = mkdtempSync(join(tmpdir(), 'arena-'));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    const games = readPublicGames({
        directory,
        apps: apps.toReversed()
    });
    expect(games.map((game) => game.title)).toEqual(['Checkers', 'Relic Hunters', 'AR Eye Hunter', 'Hearts', 'Trivia', 'Beacon Dash']);
});
