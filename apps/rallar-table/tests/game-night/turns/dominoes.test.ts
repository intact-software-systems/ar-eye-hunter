import {
    afterEach,
    assert,
    expect,
    it,
    vi
} from 'vitest';

import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import {
    blockedDominoes,
    dominoesRound,
    privateDominoesFields
} from '../../tournament/replay/dominoes-round.ts';
import { mockDominoesDeal } from '../../tournament/replay/mock-dominoes-deal.ts';
import { openTable, startTable } from '../round-table.ts';

afterEach(() => {
    vi.useRealTimers();
});

it('keeps the original deadline and private hand through forced draws, stale actions and reconnect', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const { deal, turns } = dominoesRound(46);
    using shuffle = mockDominoesDeal(deal);
    const table = await openTable('dominoes');
    table.event.title = 'Dominoes (30s) · Ada';
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'dominoes', turnSeconds: 30 });
    table.event.availableSeats = 0;
    const ruby = await table.connect('player-a', false);
    await ruby.read();
    const ivory = await table.connect('player-b', false);
    await ivory.read();
    const { match } = await ruby.read();
    assert(isApiJsonObject(match));
    const watcher = await table.connect('visitor', true);
    const opening = await watcher.read();
    expect(opening.match).toEqual({
        id: match.id,
        revision: 0,
        history: [],
        position: { chain: [], counts: [7, 7], side: 0, stockCount: 14 }
    });
    const command = { kind: 'turn', id: match.id, revision: 0, action: turns[0].action };
    for (const action of ['draw', 'pass', [0, 'right', 1], [99, 'left']]) {
        ruby.send({ ...command, action });
        expect((await ruby.read()).match).toEqual(match);
    }
    ruby.send({ ...command, deal });
    expect((await ruby.read()).match).toEqual(match);
    ivory.send(command);
    expect((await ivory.read()).match).toMatchObject({ revision: 0, position: { hand: deal.slice(7, 14) } });

    for (const [revision, { seat, action }] of turns.slice(0, 10).entries()) {
        await vi.advanceTimersByTimeAsync(1000);
        [ruby, ivory][seat].send({ ...command, revision, action });
        const current = await ruby.read();
        const other = await ivory.read();
        const publicView = await watcher.read();
        const deadline = Date.now() + 30000 - Math.max(0, revision - 7) * 1000;
        expect(current).toMatchObject({ turnDeadline: deadline, match: { revision: revision + 1 } });
        if (revision === 9) {
            expect(current.match).toMatchObject({ position: { hand: expect.arrayContaining([[3, 3], [1, 4]]) } });
            expect(other.match).toMatchObject({ position: { opponentCount: 5, stockCount: 12 } });
            expect(publicView.match).toMatchObject({ position: { counts: [5, 3], stockCount: 12 } });
            expect(JSON.stringify([other, publicView])).not.toMatch(/\[3,3\]|\[1,4\]|"hands"|"deal"|"stock"/);
            ruby.send({ ...command, revision: 8, action: 'draw' });
            expect(await ruby.read()).toEqual(current);
            const restored = await table.connect('player-a', false);
            expect(await restored.read()).toEqual(current);
            await vi.advanceTimersByTimeAsync(28000);
            const expired = await restored.read();
            expect(expired.match).toMatchObject({ revision: 11, result: { winner: 1, reason: 'Time expired' } });
            expect(JSON.stringify(expired)).not.toMatch(privateDominoesFields);
        }
    }
});

it('publishes only public placements, draws and passes through a blocked human win', async () => {
    const { deal, turns } = blockedDominoes;
    using shuffle = mockDominoesDeal(deal);
    const table = await startTable('dominoes');
    const ruby = await table.connect('player-a', false);
    await ruby.read();
    const ivory = await table.connect('player-b', false);
    const spectator = await table.connect('visitor', true);
    let { match } = await spectator.read();
    for (const [revision, { seat, action }] of turns.entries()) {
        assert(isApiJsonObject(match));
        [ruby, ivory][seat].send({ kind: 'turn', id: match.id, revision, action });
        match = (await spectator.read()).match;
        expect(match).toMatchObject({ revision: revision + 1 });
        expect(JSON.stringify(match)).not.toMatch(privateDominoesFields);
        if (action === 'draw') {
            assert(isApiJsonObject(match) && Array.isArray(match.history));
            expect(match.history.at(-1)).toBe((seat ? 'Ivory' : 'Ruby') + ' drew a tile');
        }
    }
    expect(match).toMatchObject({ result: { winner: 1, reason: 'Blocked · Ivory earns 18 points' } });
    const scores = await table.lobby('visitor', { kind: 'standings' });
    expect(await scores.read()).toMatchObject({ people: [{ wins: 1 }, { losses: 1 }], computer: [] });
});

it('finishes an Easy game including repeated computer draws and scores only the human’s computer standing', async () => {
    const { deal, turns } = dominoesRound(3);
    using shuffle = mockDominoesDeal(deal);
    const choices = turns.filter(({ seat }) => seat === 1).values();
    using random = vi.spyOn(Math, 'random').mockImplementation(() => choices.next().value!.random);
    const table = await openTable('dominoes');
    table.event.mixed = true;
    table.event.players = ['player-a'];
    table.event.availableSeats = 1;
    expect(await (await table.lobby('organizer')).read()).toEqual({ game: 'dominoes' });
    table.event.availableSeats = 0;
    const human = await table.connect('player-a', false);
    let view = await human.read();
    for (const [revision, { seat, action }] of turns.entries()) {
        if (seat !== 0) {
            continue;
        }
        const { match } = view;
        assert(isApiJsonObject(match));
        expect(match).toMatchObject({ revision, position: { side: 0 } });
        human.send({ kind: 'turn', id: match.id, revision, action });
        view = await human.read();
    }
    expect(view.match).toMatchObject({ revision: 42, result: { winner: 1, reason: 'Ivory went out · 10 points' } });
    expect(JSON.stringify(view)).not.toMatch(privateDominoesFields);
    const scores = await table.lobby('visitor', { kind: 'standings' });
    expect(await scores.read()).toMatchObject({ people: [], computer: [{ losses: 1 }] });
});

it('freezes an interrupted round without scoring or disclosing another player’s tiles', async () => {
    const { deal } = blockedDominoes;
    using shuffle = mockDominoesDeal(deal);
    const table = await startTable('dominoes');
    const ruby = await table.connect('player-a', false);
    await ruby.read();
    const ivory = await table.connect('player-b', false);
    const watcher = await table.connect('visitor', true);
    const { match } = await watcher.read();
    assert(isApiJsonObject(match));
    const { id } = match;
    await Promise.all([ruby.read(), ivory.read()]);
    ruby.send({ kind: 'turn', id, revision: 0, action: [0, 'right'] });
    await Promise.all([ruby.read(), ivory.read(), watcher.read()]);
    ruby.send({ kind: 'interrupt', id, revision: 1 });

    const round = { game: 'dominoes', interrupted: true, ready: 2, paused: false };
    const played = { id, revision: 1, history: ['Ruby · 3–5 right'] };
    const board = { side: 1, chain: [[3, 5]], stockCount: 14 };
    expect(await watcher.read()).toEqual({
        ...round,
        seat: null,
        match: { ...played, position: { ...board, counts: [6, 7] } }
    });
    expect(await ruby.read()).toEqual({
        ...round,
        seat: 0,
        match: { ...played, position: { ...board, hand: deal.slice(1, 7), opponentCount: 7 } }
    });
    const stopped = await ivory.read();
    expect(stopped).toEqual({
        ...round,
        seat: 1,
        match: { ...played, position: { ...board, hand: deal.slice(7, 14), opponentCount: 6 } }
    });

    ivory.send({ kind: 'turn', id, revision: 1, action: [0, 'right'] });
    expect(await ivory.read()).toEqual(stopped);
    const scores = await table.lobby('visitor', { kind: 'standings' });
    expect(await scores.read()).toEqual({ people: [], computer: [] });
});
