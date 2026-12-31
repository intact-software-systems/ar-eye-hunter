import {
    afterEach,
    assert,
    expect,
    it,
    vi
} from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { playComputerTurns } from '../../server/play-computer-turns.ts';
import { computeRoundTurn, createRoundMatch } from '../../server/round-match.ts';
import { chooseTurn } from '../../src/harbor-tiles/choose-turn.ts';
import { openTable } from './round-table.ts';

const blockedRed = [
    'Bend flip-270° A2',
    'Hook flip-90° F7',
    'Hook 0° B4',
    'Bend flip-90° E4',
    'Raft flip-180° C6',
    'Pier flip-180° B2',
    'Pier flip-270° A4',
    'Raft flip-270° F3'
];

afterEach(() => {
    vi.useRealTimers();
});

it('renews the same seat after a forced pass, resumes it and scores one timed disconnect', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable('harbor-tiles');
    table.event.title = 'Harbor Tiles (30s) · Alex';
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'harbor-tiles', turnSeconds: 30 });
    table.event.availableSeats = 0;
    const red = await table.connect('player-a', false);
    await red.read();
    const blue = await table.connect('player-b', false);
    const { match, turnDeadline } = await red.read();
    assert(isApiJsonObject(match));
    await blue.read();
    const watch = await table.connect('visitor', true);
    await watch.read();
    await vi.advanceTimersByTimeAsync(1000);
    const turn = { kind: 'turn', id: match.id, revision: 0, action: blockedRed[0] };
    red.send({ ...turn, points: 20 });
    expect(await red.read()).toMatchObject({ match, turnDeadline });
    for (const [revision, action] of blockedRed.entries()) {
        await vi.advanceTimersByTimeAsync(1000);
        (revision % 2 ? blue : red).send({ ...turn, revision, action });
        const current = await blue.read();
        expect(current.turnDeadline).toEqual(Date.now() + 30000);
        expect((await red.read()).match).toEqual(current.match);
        expect((await watch.read()).match).toEqual(current.match);
    }
    blue.socket.close();
    const restored = await table.connect('player-b', false);
    expect(await restored.read()).toMatchObject({ match: { revision: 8, position: { side: 1, passed: [0] } } });
    restored.socket.close();
    await vi.advanceTimersByTimeAsync(30000);
    expect((await (await table.connect('player-b', false)).read()).match).toMatchObject({ revision: 9, result: { winner: 0, reason: 'Time expired' } });
    expect(await (await table.lobby('visitor', { kind: 'standings' })).read()).toMatchObject({ people: [{ wins: 1 }, { losses: 1 }], computer: [] });
});

it('finishes a computer placement after the only human is blocked', () => {
    let play = createRoundMatch('harbor-tiles', 'sea');
    for (const [revision, action] of blockedRed.entries()) {
        play = computeRoundTurn(play, { id: 'sea', revision, seat: revision % 2 ? 1 : 0, action });
    }
    expect(play.match.position).toMatchObject({ side: 1, passed: [0] });
    expect(playComputerTurns(play, () => 0).match).toMatchObject({ revision: 9, result: { winner: 1 } });
});

it('records the untimed Easy result only on the computer court', async () => {
    const table = await openTable('harbor-tiles');
    table.event.mixed = true;
    table.event.availableSeats = 1;
    table.event.players = ['player-a'];
    const lobby = await table.lobby('organizer');
    expect(await lobby.read()).toEqual({ game: 'harbor-tiles' });
    table.event.availableSeats = 0;
    const player = await table.connect('player-a', false);
    const { match } = await player.read();
    assert(isApiJsonObject(match));
    let game = createRoundMatch('harbor-tiles', 'test');
    for (let step = 0; step < 5 && !game.match.result; step++) {
        assert(game.game === 'harbor-tiles');
        const action = chooseTurn(game.match.position, 'Medium', 0.5)!;
        player.send({ kind: 'turn', id: match.id, revision: game.match.revision, action });
        const reply = await player.read();
        expect(reply).not.toHaveProperty('turnDeadline');
        assert(isApiJsonObject(reply.match) && Array.isArray(reply.match.history));
        const history = reply.match.history;
        expect(history[game.match.revision]).toBeTypeOf('string');
        for (let revision = game.match.revision; revision < history.length; revision++) {
            const entry = history[revision];
            assert(typeof entry === 'string');
            game = computeRoundTurn(game, { id: 'test', revision, seat: game.match.position.side, action: entry.split(' · ')[1] });
        }
        expect(reply.match).toMatchObject({ revision: game.match.revision, position: game.match.position });
    }
    expect(game.match.result).toBeDefined();
    const watcher = await table.connect('visitor', true);
    expect((await watcher.read()).match).toMatchObject({ result: game.match.result });
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toMatchObject({ people: [], computer: [expect.any(Object)] });
});
