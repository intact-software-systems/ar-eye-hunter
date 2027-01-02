import {
    afterEach,
    assert,
    expect,
    it,
    vi
} from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { goGames } from '../../fixtures/event-games.ts';
import { forcedPassOpening } from '../../fixtures/forced-pass-opening.ts';
import { nightGames, type NightGame } from '../../src/game-night/round.ts';
import { goldFleet, navyFleet } from '../battleship/won-battleship-game.ts';
import { publicBoardFinishes } from '../tournament/replay/public-board-finishes.ts';
import { openTable, startTable } from './round-table.ts';

afterEach(() => {
    vi.useRealTimers();
});

async function startTimedTable(game: NightGame, capacity: 1 | 2) {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const table = await openTable(game);
    table.event.closesAt = Date.now() + 120000;
    table.event.title = nightGames[game] + ' (30s) · Alex';
    table.event.mixed = capacity === 1;
    table.event.availableSeats = capacity;
    const lobby = await table.lobby('organizer');
    expect(await lobby.read()).toEqual({ game, turnSeconds: 30 });
    table.event.availableSeats = 0;
    return table;
}

it('renews the Checkers clock only for a complete capture and times out the absent opponent once', async () => {
    const table = await startTimedTable('checkers', 2);
    const red = await table.connect('player-a', false);
    await red.read();
    const ivory = await table.connect('player-b', false);
    const { match } = await red.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Missing match');
    }

    const opening = ['c3–d4', 'f6–e5', 'd4–f6', 'e7–g5', 'g3–h4', 'd8–e7'];
    for (const [revision, move] of opening.entries()) {
        const player = revision % 2 === 0 ? red : ivory;
        player.send({ kind: 'turn', id: match.id, revision, action: move.split('–') });
        expect(await red.read()).toMatchObject({ match: { revision: revision + 1 } });
    }
    const deadline = Date.now() + 30000;
    ivory.socket.close();
    const before = await red.read();
    expect(before).toMatchObject({ ready: 1, paused: false, turnDeadline: deadline });

    await vi.advanceTimersByTimeAsync(1000);
    const capture = { kind: 'turn', id: match.id, revision: 6, action: ['h4', 'f6', 'd8'] };
    red.send({ ...capture, action: ['h4', 'f6'] });
    expect(await red.read()).toEqual(before);

    await vi.advanceTimersByTimeAsync(4000);
    red.send(capture);
    const moved = await red.read();
    expect(moved).toMatchObject({
        paused: true,
        turnDeadline: Date.now() + 30000,
        match: {
            revision: 7,
            history: [...opening, 'h4–f6–d8'],
            position: { side: 1, board: { d8: 'redKing' } }
        }
    });
    if (!isApiJsonObject(moved.match)) {
        throw new Error('Missing match after capture');
    }

    await vi.advanceTimersByTimeAsync(29999);
    const restored = await table.connect('player-a', false);
    expect(await restored.read()).toEqual(moved);
    restored.send(capture);
    expect(await restored.read()).toEqual(moved);

    await vi.advanceTimersByTimeAsync(1);
    const final = await restored.read();
    expect(final).not.toHaveProperty('turnDeadline');
    expect(final.match).toEqual({ ...moved.match, revision: 8, result: { winner: 0, reason: 'Time expired' } });
    restored.send(capture);
    expect(await restored.read()).toEqual(final);
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toEqual({
        people: [
            { player: '#K4X9XGI', wins: 1, draws: 0, losses: 0 },
            { player: '#J10FVFZ', wins: 0, draws: 0, losses: 1 }
        ],
        computer: []
    });
});

it('keeps the original deadline across handoff and rejects a move at expiry even before the timer fires', async () => {
    const table = await startTimedTable('four-in-a-row', 2);
    const first = await table.connect('player-a', false);
    expect(await first.read()).not.toHaveProperty('turnDeadline');
    const gold = await table.connect('player-b', false, { timed: false });
    const opened = await first.read();
    await gold.read();
    const deadline = Date.now() + 30000;
    expect(opened.turnDeadline).toBe(deadline);
    if (!isApiJsonObject(opened.match)) {
        throw new Error('Missing match');
    }
    vi.setSystemTime(deadline - 1);
    const red = await table.connect('player-a', false);
    expect(await red.read()).toEqual(opened);
    const turn = { kind: 'turn', action: 3, id: opened.match.id, revision: 0 };
    red.send({ ...turn, revision: 1 });
    expect(await red.read()).toEqual(opened);
    vi.setSystemTime(deadline);
    red.send({ ...turn, turnDeadline: deadline + 30000 });
    const final = await red.read();
    expect(final).not.toHaveProperty('turnDeadline');
    expect(final.match).toEqual({ ...opened.match, revision: 1, result: { winner: 1, reason: 'Time expired' } });
    expect((await gold.read()).match).toEqual(final.match);
    red.send(turn);
    expect(await red.read()).toEqual(final);
    const watcher = await table.connect('visitor', true);
    expect((await watcher.read()).match).toEqual(final.match);
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toEqual({
        people: [
            { player: '#J10FVFZ', wins: 1, draws: 0, losses: 0 },
            { player: '#K4X9XGI', wins: 0, draws: 0, losses: 1 }
        ],
        computer: []
    });
});

it('lets the connected player move on time and awards a win when the absent opponent runs out', async () => {
    const table = await startTimedTable('four-in-a-row', 2);
    const red = await table.connect('player-a', false);
    await red.read();
    const gold = await table.connect('player-b', false);
    const { match } = await red.read();
    await gold.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Missing match');
    }
    await vi.advanceTimersByTimeAsync(5000);
    gold.socket.close();
    expect(await red.read()).toMatchObject({ ready: 1, paused: false, match });
    red.send({ kind: 'turn', action: 3, id: match.id, revision: 0 });
    const moved = await red.read();
    expect(moved).toMatchObject({ ready: 1, paused: true, turnDeadline: Date.now() + 30000, match: { revision: 1 } });
    await vi.advanceTimersByTimeAsync(10000);
    const watcher = await table.connect('visitor', true);
    expect(await watcher.read()).toMatchObject({ match: moved.match, turnDeadline: moved.turnDeadline });
    await vi.advanceTimersByTimeAsync(15000);
    watcher.send({ kind: 'refresh' });
    expect(await watcher.read()).toMatchObject({ match: moved.match, turnDeadline: moved.turnDeadline });
    await vi.advanceTimersByTimeAsync(5000);
    const final = await watcher.read();
    expect(final.match).toMatchObject({ revision: 2, history: ['4'], result: { winner: 0, reason: 'Time expired' } });
    expect((await red.read()).match).toEqual(final.match);
    const restored = await table.connect('player-b', false);
    expect((await restored.read()).match).toEqual(final.match);
});

it('retires timed computer turns on release and interruption without scoring either round', async () => {
    const table = await startTimedTable('four-in-a-row', 1);
    const first = await table.connect('player-a', false);
    const { match } = await first.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Missing match');
    }
    await vi.advanceTimersByTimeAsync(1000);
    first.send({ kind: 'turn', action: 3, id: match.id, revision: 0 });
    expect(await first.read()).toMatchObject({ turnDeadline: Date.now() + 30000, match: { revision: 2 } });
    table.event.occurrence++;
    const next = await table.connect('player-a', false);
    const restarted = await next.read();
    if (!isApiJsonObject(restarted.match)) {
        throw new Error('Missing match');
    }
    next.send({ kind: 'interrupt', id: restarted.match.id, revision: 0 });
    const stopped = await next.read();
    expect(stopped.interrupted).toBe(true);
    expect(stopped).not.toHaveProperty('turnDeadline');
    await vi.advanceTimersByTimeAsync(30000);
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toEqual({ people: [], computer: [] });
});

it('ignores client requests to time a default game', async () => {
    const table = await startTable('four-in-a-row');
    const first = await table.connect('player-a', false, { timed: true });
    await first.read();
    const second = await table.connect('player-b', false, { timed: true });
    expect(await second.read()).not.toHaveProperty('turnDeadline');
});

it('does not award a timeout on a released court before the next player connects', async () => {
    const table = await startTimedTable('four-in-a-row', 1);
    const player = await table.connect('player-a', false);
    expect(await player.read()).toMatchObject({ turnDeadline: Date.now() + 30000 });
    table.event.occurrence++;
    table.event.availableSeats = 1;
    await vi.advanceTimersByTimeAsync(15000);
    const before = await table.lobby('visitor', { kind: 'standings' });
    expect(await before.read()).toEqual({ people: [], computer: [] });
    await vi.advanceTimersByTimeAsync(15000);
    expect(await player.read()).toEqual({ closed: 4004 });
    const after = await table.lobby('visitor', { kind: 'standings' });
    expect(await after.read()).toEqual({ people: [], computer: [] });
});

it('settles an elapsed turn once when the same court is verified after everyone disconnected', async () => {
    const table = await startTimedTable('four-in-a-row', 1);
    const player = await table.connect('player-a', false);
    const { match } = await player.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Missing match');
    }
    player.socket.close(1000);
    expect(await player.read()).toEqual({ closed: 1000 });
    await vi.advanceTimersByTimeAsync(31000);
    const unverified = await table.lobby('visitor', { kind: 'standings' });
    expect(await unverified.read()).toEqual({ people: [], computer: [] });

    const restored = await table.connect('player-a', false);
    const final = await restored.read();
    expect(final.match).toEqual({ ...match, revision: 1, result: { winner: 1, reason: 'Time expired' } });
    const watcher = await table.connect('visitor', true);
    expect((await watcher.read()).match).toEqual(final.match);
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toEqual({
        people: [],
        computer: [{ player: '#K4X9XGI', wins: 0, draws: 0, losses: 1 }]
    });
});

it('renews the Hex clock for a swap without swapping the players', async () => {
    const table = await startTimedTable('hex', 2);
    const red = await table.connect('player-a', false);
    await red.read();
    const blue = await table.connect('player-b', false);
    const { match } = await red.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Missing match');
    }

    red.send({ kind: 'turn', id: match.id, revision: 0, action: 58 });
    expect(await red.read()).toMatchObject({ match: { revision: 1 } });
    await vi.advanceTimersByTimeAsync(5000);
    const swap = { kind: 'turn', id: match.id, revision: 1, action: 'swap' };
    blue.send(swap);
    const swapped = await red.read();
    expect(swapped).toMatchObject({
        seat: 0,
        turnDeadline: Date.now() + 30000,
        match: { revision: 2, position: { side: 0, last: 38 }, history: ['D6', 'Swap D6 → F4'] }
    });
    await vi.advanceTimersByTimeAsync(25000);
    red.send({ ...swap, revision: 2 });
    expect(await red.read()).toEqual(swapped);
    red.send({ ...swap, revision: 2, action: 58 });
    expect(await red.read()).toMatchObject({ match: { revision: 3, position: { side: 1 } } });
});

it('renews White’s clock after a forced Reversi pass and scores only the next expired turn', async () => {
    const table = await startTimedTable('reversi', 2);
    const black = await table.connect('player-a', false);
    await black.read();
    const white = await table.connect('player-b', false);
    const { match } = await black.read();
    if (!isApiJsonObject(match)) {
        throw new Error('Missing match');
    }

    const turn = { kind: 'turn', id: match.id };
    for (const [revision, action] of forcedPassOpening.slice(0, -1).entries()) {
        const mover = revision % 2 ? white : black;
        mover.send({ ...turn, revision, action });
        expect(await black.read()).toMatchObject({ match: { revision: revision + 1 } });
    }

    await vi.advanceTimersByTimeAsync(5000);
    white.send({ ...turn, revision: 7, action: forcedPassOpening[7] });
    const passed = await black.read();
    expect(passed).toMatchObject({
        turnDeadline: Date.now() + 30000,
        match: { revision: 8, position: { side: 1, passed: 0 } }
    });

    await vi.advanceTimersByTimeAsync(1000);
    const resumed = await table.connect('player-b', false);
    const ready = await resumed.read();
    expect(ready).toEqual({ ...passed, seat: 1 });
    const next = { ...turn, revision: 8, action: 'e3' };
    black.send(next);
    expect(await black.read()).toEqual(passed);
    resumed.send({ ...next, revision: 7 });
    expect(await resumed.read()).toEqual(ready);
    resumed.send({ ...next, action: 'f8' });
    expect(await resumed.read()).toEqual(ready);

    await vi.advanceTimersByTimeAsync(25000);
    resumed.send(next);
    expect(await resumed.read()).toMatchObject({
        turnDeadline: Date.now() + 30000,
        match: { revision: 9, position: { side: 0 } }
    });
    await vi.advanceTimersByTimeAsync(30000);
    const final = await resumed.read();
    expect(final.match).toMatchObject({ revision: 10, result: { winner: 1, reason: 'Time expired' } });
    resumed.send(next);
    expect(await resumed.read()).toEqual(final);
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toEqual({
        people: [
            { player: '#J10FVFZ', wins: 1, draws: 0, losses: 0 },
            { player: '#K4X9XGI', wins: 0, draws: 0, losses: 1 }
        ],
        computer: []
    });
});

it.each([1, 2] as const)('times only shots on a Battleship court with %i human seats', async (capacity) => {
    const table = await startTimedTable('battleship', capacity);
    const navy = await table.connect('player-a', false);
    if (capacity === 2) {
        await navy.read();
        await table.connect('player-b', false);
    }
    const initial = await navy.read();
    expect(initial).not.toHaveProperty('turnDeadline');
    assert(isApiJsonObject(initial.match));
    const turn = { kind: 'turn', id: initial.match.id };
    await vi.advanceTimersByTimeAsync(31000);
    navy.send({ ...turn, revision: 0, action: navyFleet });

    if (capacity === 2) {
        const deployed = await navy.read();
        expect(deployed).not.toHaveProperty('turnDeadline');
        expect(deployed.match).toMatchObject({ revision: 1 });
        await vi.advanceTimersByTimeAsync(31000);
        const gold = await table.connect('player-b', false);
        const setup = await gold.read();
        expect(setup).not.toHaveProperty('turnDeadline');
        expect(setup.match).toMatchObject({ revision: 1, position: { fleet: [] } });
        navy.socket.close();
        const paused = await gold.read();
        expect(paused.paused).toBe(true);
        const deploy = { ...turn, revision: 1, action: goldFleet };
        gold.send(deploy);
        expect(await gold.read()).toEqual(paused);
        await vi.advanceTimersByTimeAsync(5000);
        const returned = await table.connect('player-a', false);
        const deadline = Date.now() + 30000;
        expect(await returned.read()).toMatchObject({
            paused: false,
            turnDeadline: deadline,
            match: { revision: 2, history: ['Navy deployed', 'Gold deployed'], position: { side: 0, fleet: navyFleet } }
        });
        const committed = await gold.read();
        expect(committed).toMatchObject({
            turnDeadline: deadline,
            match: { revision: 2, position: { fleet: goldFleet, settingUp: false } }
        });
        await vi.advanceTimersByTimeAsync(1000);
        gold.send(deploy);
        expect(await gold.read()).toEqual(committed);
        await vi.advanceTimersByTimeAsync(4000);
    }
    else {
        expect(await navy.read()).toMatchObject({ turnDeadline: Date.now() + 30000, match: { revision: 2 } });
        await vi.advanceTimersByTimeAsync(5000);
    }

    const player = await table.connect('player-a', false);
    const ready = await player.read();
    expect(ready).toMatchObject({
        turnDeadline: Date.now() + 25000,
        match: { position: { fleet: navyFleet, settingUp: false } }
    });
    player.send({ ...turn, revision: 1, action: 50 });
    expect(await player.read()).toEqual(ready);
    player.send({ ...turn, revision: 2, action: 50 });
    const moved = await player.read();
    const revision = capacity === 1 ? 4 : 3;
    expect(moved).toMatchObject({ turnDeadline: Date.now() + 30000, match: { revision } });
    await vi.advanceTimersByTimeAsync(29999);
    player.send({ ...turn, revision, action: 50 });
    expect(await player.read()).toEqual(moved);
    await vi.advanceTimersByTimeAsync(1);
    const final = await player.read();
    expect(final).not.toHaveProperty('turnDeadline');
    expect(final.match).toMatchObject({
        revision: revision + 1,
        result: { winner: capacity === 1 ? 1 : 0, reason: 'Time expired' }
    });
    player.send({ ...turn, revision, action: 51 });
    expect(await player.read()).toEqual(final);
    const standings = await table.lobby('visitor', { kind: 'standings' });
    expect(await standings.read()).toMatchObject(
        capacity === 1
            ? { people: [], computer: [{ losses: 1 }] }
            : { people: [{ wins: 1 }, { losses: 1 }], computer: [] }
    );
});

it('commits a Morris mill with its removal before restarting the clock', async () => {
    const [morris] = publicBoardFinishes;
    const table = await startTimedTable(morris.game, 2);
    const ivory = await table.connect('player-a', false);
    await ivory.read();
    const onyx = await table.connect('player-b', false);
    const { match } = await ivory.read();
    assert(isApiJsonObject(match));
    for (const [revision, action] of morris.actions.slice(0, 4).entries()) {
        const mover = revision % 2 ? onyx : ivory;
        mover.send({ kind: 'turn', id: match.id, revision, action });
        expect(await ivory.read()).toMatchObject({ match: { revision: revision + 1 } });
    }

    const turn = { kind: 'turn', id: match.id, revision: 4, action: morris.actions[4] };
    const deadline = Date.now() + 30000;
    await vi.advanceTimersByTimeAsync(5000);
    ivory.send({ ...turn, action: { ...turn.action, remove: null } });
    const unchanged = await ivory.read();
    expect(unchanged).toMatchObject({
        turnDeadline: deadline,
        match: { revision: 4, history: ['a7', 'c5', 'd7', 'e5'] }
    });
    const watcher = await table.connect('visitor', true);
    expect(await watcher.read()).toEqual({ ...unchanged, seat: null });
    ivory.send(turn);
    const moved = await watcher.read();
    expect(moved).toMatchObject({
        turnDeadline: Date.now() + 30000,
        match: {
            revision: 5,
            history: ['a7', 'c5', 'd7', 'e5', 'g7×c5'],
            position: { board: { 2: 0, 16: null }, side: 1 }
        }
    });
});

it('gives a bonus sow a fresh clock that survives disconnect and rejects stale play', async () => {
    const table = await startTimedTable('mancala', 2);
    const teal = await table.connect('player-a', false);
    await teal.read();
    const amber = await table.connect('player-b', false);
    const { match } = await amber.read();
    assert(isApiJsonObject(match));

    await vi.advanceTimersByTimeAsync(5000);
    const turn = { kind: 'turn', id: match.id, revision: 0, action: 2 };
    teal.send(turn);
    const bonus = await amber.read();
    expect(bonus).toMatchObject({
        turnDeadline: Date.now() + 30000,
        match: { revision: 1, position: { side: 0 }, history: ['Pit 3'] }
    });
    teal.socket.close();
    expect(await amber.read()).toMatchObject({ paused: true, turnDeadline: bonus.turnDeadline });
    await vi.advanceTimersByTimeAsync(26000);
    const resumed = await table.connect('player-a', false);
    const ready = await resumed.read();
    expect(ready).toEqual({ ...bonus, seat: 0 });
    resumed.send({ ...turn, action: 1 });
    expect(await resumed.read()).toEqual(ready);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await resumed.read()).toMatchObject({
        match: { revision: 2, history: ['Pit 3'], result: { winner: 1, reason: 'Time expired' } }
    });
});

it.each(goGames)('%s suspends expiry through review, then gives the resuming player a full turn', async (game) => {
    const table = await startTimedTable(game, 2);
    const black = await table.connect('player-a', false);
    await black.read();
    const white = await table.connect('player-b', false);
    const opening = await black.read();
    assert(isApiJsonObject(opening.match));
    const turn = { kind: 'turn', id: opening.match.id };
    const points = { go: 81, 'go-13': 169, 'go-19': 361 }[game];
    for (const action of [points, 'agree', 'resume', '0']) {
        black.send({ ...turn, revision: 0, action });
        expect(await black.read()).toEqual(opening);
    }
    black.send({ ...turn, revision: 0, action: 0, winner: 0 });
    expect(await black.read()).toEqual(opening);

    for (const [revision, action] of [0, 1, 'pass', 'pass', 0, 0, 'agree'].entries()) {
        await vi.advanceTimersByTimeAsync(1000);
        const mover = revision % 2 ? white : black;
        mover.send({ ...turn, revision, action });
        const view = await black.read();
        expect(view.match).toMatchObject({ revision: revision + 1 });
        expect(view.turnDeadline).toBe(revision < 3 ? Date.now() + 30000 : undefined);
    }

    await vi.advanceTimersByTimeAsync(31000);
    const returned = await table.connect('player-b', false);
    const pending = await returned.read();
    expect(pending).not.toHaveProperty('turnDeadline');
    expect(pending.match).toMatchObject({ revision: 7, position: { side: 1, dead: [], agreed: true, passes: 2 } });
    returned.send({ ...turn, revision: 6, action: 'agree' });
    expect(await returned.read()).toEqual(pending);
    returned.send({ ...turn, revision: 7, action: 'resume' });
    const resumed = await returned.read();
    expect(resumed).toMatchObject({
        turnDeadline: Date.now() + 30000,
        match: { revision: 8, position: { side: 1, agreed: false, passes: 0 } }
    });

    const spectator = await table.connect('visitor', true);
    expect(await spectator.read()).toEqual({ ...resumed, seat: null });
    for (const [index, action] of ['pass', 'pass', 'agree', 'agree'].entries()) {
        const mover = index % 2 ? black : returned;
        mover.send({ ...turn, revision: 8 + index, action });
        const view = await spectator.read();
        expect(view.turnDeadline).toBe(index === 0 ? Date.now() + 30000 : undefined);
        if (index === 3) {
            expect(view.match).toMatchObject({
                revision: 12,
                result: { winner: 1, reason: 'Black 1 · White 8.5 · White by 7.5' }
            });
        }
    }
    const scores = await table.lobby('visitor', { kind: 'standings' });
    expect(await scores.read()).toMatchObject({ people: [{ wins: 1 }, { losses: 1 }], computer: [] });
});

it.each(goGames)('%s times the actual position after a Computer pass, dispute and agreement', async (game) => {
    const table = await startTimedTable(game, 1);
    const black = await table.connect('player-a', false);
    const { match } = await black.read();
    assert(isApiJsonObject(match));
    const pass = { kind: 'turn', id: match.id, action: 'pass' };
    await vi.advanceTimersByTimeAsync(1000);
    black.send({ ...pass, revision: 0 });
    const reply = await black.read();
    expect(reply).toMatchObject({
        turnDeadline: Date.now() + 30000,
        match: { revision: 2, position: { side: 0, passes: 0 } }
    });
    assert(isApiJsonObject(reply.match) && isApiJsonObject(reply.match.position));
    const stone = reply.match.position.last;
    assert(typeof stone === 'number');
    black.send({ ...pass, revision: 2 });
    const scoring = await black.read();
    expect(scoring).not.toHaveProperty('turnDeadline');
    expect(scoring.match).toMatchObject({ revision: 4, position: { side: 0, passes: 2 } });

    await vi.advanceTimersByTimeAsync(31000);
    black.send({ ...pass, revision: 4, action: stone });
    const dispute = await black.read();
    expect(dispute).toMatchObject({
        turnDeadline: Date.now() + 30000,
        match: { revision: 7, position: { side: 0, passes: 0, dead: [] } }
    });
    black.send({ ...pass, revision: 7 });
    expect(await black.read()).not.toHaveProperty('turnDeadline');
    black.send({ ...pass, revision: 9, action: 'agree' });
    const final = await black.read();
    expect(final).not.toHaveProperty('turnDeadline');
    expect(final.match).toMatchObject({ revision: 11, result: { winner: 1 } });
    const scores = await table.lobby('visitor', { kind: 'standings' });
    expect(await scores.read()).toMatchObject({ people: [], computer: [{ losses: 1 }] });
});
