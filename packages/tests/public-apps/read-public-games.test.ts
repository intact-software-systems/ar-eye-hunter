import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    expect,
    it,
    onTestFinished
} from 'vitest';

import { readPublicGames } from '../../../scripts/public-apps/read-public-games.ts';

it('suspends selected launches for a comma-separated list with spaces without dropping descriptions', () => {
    const directory = mkdtempSync(join(tmpdir(), 'arena-'));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    const games = readPublicGames(directory, 'rallar-table, relic-hunters-v1');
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
    const games = readPublicGames(directory, '');
    expect(games.find((game) => game.gameKey === 'rallar-cards/hearts')).toEqual({
        title: 'Hearts',
        app: 'Rallar Cards',
        gameKey: 'rallar-cards/hearts',
        description: expect.stringMatching(/Maximum 4 players.*lowest score/)
    });
    expect(games.find((game) => game.gameKey === 'rallar-party/trivia')).toEqual({
        title: 'Trivia',
        app: 'Rallar Party',
        gameKey: 'rallar-party/trivia',
        description: expect.stringMatching(/Maximum 6 players.*correct answer/)
    });
});
