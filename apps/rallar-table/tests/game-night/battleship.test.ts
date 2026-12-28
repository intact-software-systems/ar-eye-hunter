import { expect, it } from 'vitest';

import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';

import {
    openTable,
    startTable,
    type RoundClient,
    type RoundTable
} from './round-table.ts';

const navyFleet = [0, 10, 20, 30, 40];
const goldFleet = [50, 60, 70, 80, 90];

it('refuses an unbound court and derives Battleship only from an active lobby session and durable title', async () => {
    const table = await openTable('battleship');
    const unbound = await table.connect('visitor', true);
    expect(await unbound.read()).toEqual({ closed: 4004 });
    const wrong = await table.lobby('visitor', { sessionId: 'session-player-a' });
    expect(await wrong.read()).toEqual({ closed: 4001 });
    table.event.source = 'cache';
    const cached = await table.lobby('visitor');
    expect(await cached.read()).toEqual({ closed: 4001 });
    table.event.source = 'durable';
    table.event.title = 'Unknown · Alex';
    const unsupported = await table.lobby('visitor');
    expect(await unsupported.read()).toEqual({ closed: 4001 });
    table.event.title = 'Battleship · Alex';
    const guest = await table.lobby('visitor', { game: 'checkers' });
    expect(await guest.read()).toEqual({ game: 'battleship' });
    expect(await guest.read()).toEqual({ closed: 1000 });
    table.event.title = 'Checkers · Alex';
    const conflicting = await table.lobby('organizer');
    expect(await conflicting.read()).toEqual({ closed: 4001 });
    for (const game of [null, 'checkers', 'constructor']) {
        const watcher = await table.connect('visitor', true, { game });
        expect(await watcher.read()).toEqual({ closed: 4001 });
        const player = await table.connect('player-a', false, { game });
        expect(await player.read()).toEqual({ closed: 4001 });
    }
    const allowed = await table.connect('visitor', true);
    expect(await allowed.read()).toMatchObject({ game: 'battleship', seat: null });
});

it.each([0, 1])('interrupts an occupied occurrence on a fresh referee with %i free seats until release', async (availableSeats) => {
    const table = await openTable('battleship');
    table.event.availableSeats = availableSeats;
    const guest = await table.lobby('visitor');
    expect(await guest.read()).toEqual({ game: 'battleship' });
    const watcher = await table.connect('visitor', true);
    expect(await watcher.read()).toMatchObject({ interrupted: true });
    const first = await table.connect('player-a', false);
    expect(await first.read()).toMatchObject({ interrupted: true });
    table.event.availableSeats = 0;
    const second = await table.connect('player-b', false);
    const view = await second.read();
    expect(view).toMatchObject({ interrupted: true, paused: false });
    expect(view).not.toHaveProperty('match');
    table.event.occurrence++;
    await startBattle(table);
});

interface Battle {
    readonly navy: RoundClient;
    readonly gold: RoundClient;
    readonly id: string;
}

async function startBattle(table: RoundTable): Promise<Battle> {
    const [first, second] = table.event.players;
    const navy = await table.connect(first, false);
    expect(await navy.read()).toMatchObject({ ready: 1, game: 'battleship' });
    const gold = await table.connect(second, false);
    const view = await navy.read();
    expect(view).toMatchObject({ ready: 2, seat: 0, paused: false, match: { revision: 0, history: [], position: { fleet: [], side: 0, settingUp: true } } });
    expect(await gold.read()).toMatchObject({ ready: 2, seat: 1, match: view.match });
    if (!isApiJsonObject(view.match) || typeof view.match.id !== 'string') {
        throw new Error('Missing Battleship match');
    }
    return { navy, gold, id: view.match.id };
}

it('sends only each recipient’s allowed fields from deployment through victory, even after a disconnect', async () => {
    const table = await startTable('battleship');
    const { navy, gold, id } = await startBattle(table);
    const watcher = await table.connect('organizer', true);
    const initial = await watcher.read();
    expect(initial).toEqual({
        game: 'battleship',
        seat: null,
        ready: 2,
        paused: false,
        interrupted: false,
        match: { id, revision: 0, history: [], position: { side: 0, settingUp: true, shots: [], incoming: [] } }
    });
    const opening = { kind: 'turn', id, revision: 0, action: navyFleet };
    watcher.send(opening);
    expect(await watcher.read()).toEqual(initial);
    gold.send(opening);
    expect(await gold.read()).toMatchObject({ match: { revision: 0 } });
    for (const action of [[1], [0, 0, 0, 0, 0], ['a3', 'b4'], false, 23]) {
        navy.send({ ...opening, action });
        expect(await navy.read()).toMatchObject({ match: { revision: 0 } });
    }

    const shots: ApiJsonObject[] = [];
    const incoming: ApiJsonObject[] = [];
    const history: string[] = [];
    let result: ApiJsonObject | undefined;
    function expected(seat: number | null) {
        const revision = history.length;
        const position = {
            side: revision % 2,
            settingUp: revision < 2,
            shots: seat === 1 ? incoming : shots,
            incoming: seat === 1 ? shots : incoming,
            ...(seat === null ? {} : { fleet: seat === 0 ? navyFleet : revision < 2 ? [] : goldFleet }),
            ...(result && { result })
        };
        return {
            game: 'battleship',
            ready: 2,
            seat,
            paused: false,
            interrupted: false,
            match: { id, revision, history, position, ...(result && { result }) }
        };
    }

    navy.send(opening);
    history.push('Navy deployed');
    expect(await navy.read()).toEqual(expected(0));
    expect(await gold.read()).toEqual(expected(1));
    expect(await watcher.read()).toEqual(expected(null));
    const lobby = await table.lobby('visitor');
    expect(await lobby.read()).toEqual({ game: 'battleship' });
    navy.socket.terminate();
    expect(await gold.read()).toEqual({ ...expected(1), ready: 1, paused: true });
    expect(await watcher.read()).toEqual({ ...expected(null), ready: 1, paused: true });
    const restored = await table.connect('player-a', false);
    expect(await restored.read()).toEqual(expected(0));
    expect(await gold.read()).toEqual(expected(1));
    expect(await watcher.read()).toEqual(expected(null));

    gold.send({ ...opening, revision: 1, action: goldFleet });
    history.push('Gold deployed');
    expect(await restored.read()).toEqual(expected(0));
    expect(await gold.read()).toEqual(expected(1));
    expect(await watcher.read()).toEqual(expected(null));
    restored.send(opening);
    expect(await restored.read()).toEqual(expected(0));

    const targets = [50, 51, 52, 53, 54, 60, 61, 62, 63, 70, 71, 72, 80, 81, 82, 90, 91];
    for (const [index, cell] of targets.entries()) {
        const mark = [54, 63, 72, 82, 91].includes(cell) ? 'Sunk' : 'Hit';
        restored.send({ ...opening, revision: history.length, action: cell });
        shots.push({ cell, mark });
        history.push('Navy ' + label(cell) + ' · ' + mark);
        if (cell === 91) {
            result = { winner: 0, reason: 'Navy sank all five ships.' };
        }
        expect(await restored.read()).toEqual(expected(0));
        expect(await gold.read()).toEqual(expected(1));
        expect(await watcher.read()).toEqual(expected(null));
        if (!result) {
            const miss = index + 50;
            gold.send({ ...opening, revision: history.length, action: miss });
            incoming.push({ cell: miss, mark: 'Miss' });
            history.push('Gold ' + label(miss) + ' · Miss');
            expect(await restored.read()).toEqual(expected(0));
            expect(await gold.read()).toEqual(expected(1));
            expect(await watcher.read()).toEqual(expected(null));
        }
    }
    gold.send({ ...opening, revision: history.length, action: 0 });
    expect(await gold.read()).toEqual(expected(1));
});

function label(cell: number) {
    return 'ABCDEFGHIJ'[Math.floor(cell / 10)] + (1 + cell % 10);
}

it('denies a replacement offer for the same principal access to their former seat', async () => {
    const table = await startTable('battleship');
    const { navy, id } = await startBattle(table);
    navy.send({ kind: 'turn', id, revision: 0, action: navyFleet });
    expect(await navy.read()).toMatchObject({ match: { revision: 1 } });
    table.event.players = ['player-b', 'player-a'];
    const replacement = await table.connect('player-a', false);
    expect((await replacement.read()).closed).toEqual(4001);
});

it('rotates fleets with the occurrence and reveals no former seat to a returning watcher', async () => {
    const table = await startTable('battleship');
    const { navy, gold, id } = await startBattle(table);
    const opening = { kind: 'turn', id, revision: 0, action: navyFleet };
    navy.send(opening);
    expect(await navy.read()).toMatchObject({ match: { revision: 1 } });
    expect(await gold.read()).toMatchObject({ match: { revision: 1 } });
    table.event.occurrence++;
    table.event.players = ['visitor', 'player-a'];
    gold.send({ ...opening, revision: 1, action: goldFleet });
    expect(await gold.read()).toEqual({ closed: 4004 });
    expect(await navy.read()).toEqual({ closed: 4004 });
    const former = await table.connect('player-b', false);
    expect(await former.read()).toEqual({ closed: 4001 });
    const next = await startBattle(table);
    expect(next.id).not.toEqual(id);
    next.navy.send(opening);
    expect(await next.navy.read()).toMatchObject({ match: { revision: 0 } });
    next.navy.send({ ...opening, id: next.id, action: goldFleet });
    expect(await next.navy.read()).toMatchObject({ match: { revision: 1, position: { fleet: goldFleet } } });
    const watcher = await table.connect('player-b', true);
    const position = { side: 1, settingUp: true, shots: [], incoming: [] };
    const match = { id: next.id, revision: 1, history: ['Navy deployed'], position };
    const view = { game: 'battleship', seat: null, ready: 2, paused: false, interrupted: false, match };
    expect(await watcher.read()).toEqual(view);
    expect(await next.gold.read()).toEqual({ ...view, seat: 1, match: { ...match, position: { ...position, fleet: [] } } });
    watcher.send({ ...opening, id: next.id, revision: 1 });
    expect(await watcher.read()).toEqual(view);
});

it('drops the game binding at expiry and closes open watchers without a command', async () => {
    const table = await openTable('battleship');
    table.event.closesAt = Date.now() + 500;
    const guest = await table.lobby('visitor');
    expect(await guest.read()).toEqual({ game: 'battleship' });
    const watcher = await table.connect('visitor', true);
    expect(await watcher.read()).toMatchObject({ seat: null });
    expect(await watcher.read()).toEqual({ closed: 4004 });
    table.event.closesAt = Date.now() + 60000;
    const stale = await table.connect('visitor', true);
    expect(await stale.read()).toEqual({ closed: 4004 });
});

it('rechecks the sender’s active session before accepting deployment and before returning a private view', async () => {
    const table = await startTable('battleship');
    const { navy, gold, id } = await startBattle(table);
    table.event.inactive = 'player-a';
    const opening = { kind: 'turn', id, revision: 0, action: navyFleet };
    navy.send(opening);
    expect(await navy.read()).toEqual({ closed: 4001 });
    expect(await gold.read()).toMatchObject({ paused: true, match: { revision: 0 } });
    table.event.inactive = undefined;
    const restored = await table.connect('player-a', false);
    expect(await restored.read()).toMatchObject({ match: { revision: 0 } });
    expect(await gold.read()).toMatchObject({ paused: false });
    restored.send(opening);
    expect(await restored.read()).toMatchObject({ match: { revision: 1 } });
    expect(await gold.read()).toMatchObject({ match: { revision: 1 } });
    table.event.inactive = 'player-a';
    gold.send({ ...opening, revision: 1, action: goldFleet });
    expect(await restored.read()).toEqual({ closed: 4001 });
    expect(await gold.read()).toMatchObject({ paused: true, match: { revision: 1, position: { fleet: [] } } });
});
