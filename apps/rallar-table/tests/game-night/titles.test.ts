import { expect, it } from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { readNightTitle } from '../../src/game-night/round.ts';
import { startTable } from './round-table.ts';

const openings = [
    { game: 'hex', illegal: 'swap', action: 58, notation: 'D6' },
    { game: 'nine-mens-morris', illegal: { from: null, to: 0, remove: 1 }, action: { from: null, to: 0, remove: null }, notation: 'a7' },
    { game: 'hnefatafl', illegal: { from: 56, to: 46 }, action: { from: 56, to: 45 }, notation: 'b6–b7' },
    { game: 'mancala', illegal: 7, action: 0, notation: 'Pit 1' },
    { game: 'reversi', illegal: 'a1', action: 'c4', notation: 'c4' },
    { game: 'four-in-a-row', illegal: 7, action: 3, notation: '4' }
] as const;

it.each(openings)('$game enforces the seat and rules before sharing a public move', async ({ game, illegal, action, notation }) => {
    const table = await startTable(game);
    const first = await table.connect('player-a', false);
    await first.read();
    const second = await table.connect('player-b', false);
    const opening = await first.read();
    const { match } = opening;
    if (!isApiJsonObject(match)) {
        throw new Error('Expected an opening position');
    }
    const opponent = await second.read();
    const watcher = await table.connect('visitor', true);
    const watching = await watcher.read();
    expect(watching).toEqual({ game, seat: null, ready: 2, paused: false, interrupted: false, match });
    const turn = { kind: 'turn', id: match.id, revision: 0, action };
    watcher.send(turn);
    expect(await watcher.read()).toEqual(watching);
    second.send(turn);
    expect(await second.read()).toEqual(opponent);
    first.send({ ...turn, action: illegal });
    expect(await first.read()).toEqual(opening);
    first.send(turn);
    const update = await watcher.read();
    expect(update).toMatchObject({ game, seat: null, match: { revision: 1, history: [notation], position: { side: 1 } } });
    expect(JSON.stringify(update)).not.toMatch(/session-|fixture-|party-|recovery-|organizer|player-/);
    expect((await first.read()).match).toEqual(update.match);
    expect((await second.read()).match).toEqual(update.match);
    if (game === 'hex') {
        second.send({ ...turn, action: 'swap', revision: 1 });
        expect(await watcher.read()).toMatchObject({
            match: { revision: 2, history: ['D6', 'Swap D6 → F4'], position: { side: 0 } }
        });
    }
});

it('opens mixed invitations with distinct games in either court order and preserves the host label', () => {
    expect(readNightTitle('Festival Faces + Ridge Lines · Ada · TV')).toEqual({
        game: 'festival-faces',
        secondGame: 'ridge-lines',
        timed: false,
        host: 'Ada · TV'
    });
    expect(readNightTitle('Ridge Lines + Festival Faces · Bo')).toEqual({
        game: 'ridge-lines',
        secondGame: 'festival-faces',
        timed: false,
        host: 'Bo'
    });
    expect(readNightTitle('Checkers + Hearts · Bo')).toMatchObject({ secondGame: 'hearts' });
    expect(readNightTitle('Festival Faces + Hearts · Bo')).toBeUndefined();
    expect(readNightTitle('Festival Faces + Festival Faces · Bo')).toBeUndefined();
});
