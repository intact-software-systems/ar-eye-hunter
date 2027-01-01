import { expect, it } from 'vitest';

import { GameNight } from '../server/game-night.ts';
import { mockDice } from './tournament/replay/mock-dice.ts';

it('requires the same completed match, game version and unanimous votes to change titles', () => {
    const night = new GameNight({ authority: 'server', groupId: 'table', principalId: 'A', owner: 'A', gameId: 'ludo', version: 1, count: 4 });
    for (const id of ['A', 'B', 'C', 'D']) {
        night.join(id);
    }
    const first = night.read('A');
    const command = { id: first.match!.id, revision: 0, series: first.series, kind: 'suggest', game: 'chinese-checkers', version: 1 };
    night.accept('A', command);
    expect(night.read('A').proposal).toBeUndefined();
    night.accept('A', { ...command, kind: 'resign' });
    command.revision++;
    for (const invalid of [{ game: 'dominoes' }, { version: 99 }, { id: 'old' }]) {
        night.accept('A', { ...command, ...invalid });
        expect(night.read('A').proposal).toBeUndefined();
    }
    night.accept('A', command);
    const initial = night.read('B').proposal!;
    night.accept('C', { ...command, kind: 'decline', proposal: initial.id });
    night.accept('B', command);
    const proposal = night.read('C').proposal!;
    expect(proposal.id).not.toBe(initial.id);
    const yes = { ...command, kind: 'agree', proposal: proposal.id };
    for (const seat of ['A', 'B', 'C', 'C', 'X']) {
        night.accept(seat, yes);
    }
    night.accept('D', { ...yes, proposal: initial.id });
    expect(night.read('D').series).toBe(first.series);
    night.accept('D', yes);
    const next = night.read('B');
    expect(next.game).toBe('chinese-checkers');
    expect(next.match!.id).not.toBe(first.match!.id);
    night.accept('B', command);
    expect(night.read('B').proposal).toBeUndefined();
});

const table = { authority: 'host' as const, groupId: 'table', principalId: 'B', owner: 'A', gameId: 'checkers', version: 1, count: 2 };

it.each([{ count: 3 }, { gameId: 'unknown' }, { version: 2 }])('rejects unsupported admission %j', (change) => {
    expect(() => new GameNight({ ...table, ...change })).toThrow(RangeError);
});

it('reserves the owner slot and requires both peers to confirm the exact same result', () => {
    const night = new GameNight(table);
    expect(night.join('B')).toBe(true);
    expect(night.join('C')).toBe(false);
    expect(night.read('B')).toMatchObject({ seat: 1, ready: 1 });
    const command = { kind: 'suggest', game: 'battleship', version: 1, series: '', id: 'checkers-result', revision: 8 };
    night.accept('B', command);
    expect(night.read('B').proposal).toBeUndefined();
    night.join('A');
    night.accept('B', command);
    const proposal = night.read('A').proposal!;
    night.accept('A', { ...command, game: 'reversi' });
    const agree = { ...command, kind: 'agree', proposal: proposal.id };
    for (const invalid of [{ id: 'old' }, { revision: 7 }, { game: 'reversi' }, { version: 2 }, { series: 'old' }]) {
        night.accept('A', { ...agree, ...invalid });
    }
    expect(night.read('A').proposal).toMatchObject({ id: proposal.id, agreed: false, votes: 1 });
    night.accept('A', agree);
    const next = night.read('A');
    expect(next.game).toBe('battleship');
    expect(next.match?.revision).toBe(0);
    expect(next.series).not.toBe('');
    expect(night.join('B')).toBe(true);
    expect(night.read('B').match?.id).toBe(next.match?.id);
    night.accept('A', { kind: 'resign', id: next.match!.id, revision: 0 });
    const back = { ...command, game: 'checkers', series: next.series, id: next.match!.id, revision: 1 };
    night.accept('A', back);
    night.accept('B', { ...back, kind: 'agree', proposal: night.read('B').proposal!.id });
    expect(night.read('B')).toMatchObject({ game: 'checkers', seat: 1, ready: 2, match: undefined });
    night.accept('B', command);
    expect(night.read('B').proposal).toBeUndefined();
});

it('holds a rematch vote during a proposal and permits declining even with a stale result', () => {
    const night = new GameNight({ ...table, gameId: 'ludo', authority: 'server' });
    night.join('A');
    night.join('B');
    const id = night.read('A').match!.id;
    night.accept('A', { kind: 'resign', id, revision: 0 });
    const rematch = { kind: 'rematch', id, revision: 1 };
    night.accept('A', rematch);
    night.accept('B', { ...rematch, series: '', kind: 'suggest', game: 'checkers', version: 1 });
    const proposal = night.read('A').proposal!.id;
    night.accept('B', rematch);
    expect(night.read('B').match?.id).toBe(id);
    night.accept('A', { kind: 'decline', proposal, series: '', id: 'old', revision: 0 });
    night.accept('B', rematch);
    expect(night.read('B').match?.id).not.toBe(id);
});

const openings = [
    { gameId: 'checkers', action: ['a3', 'b4'] },
    { gameId: 'nine-mens-morris', action: { from: null, to: 0, remove: null } },
    { gameId: 'reversi', action: 'c4' },
    { gameId: 'four-in-a-row', action: 3 },
    { gameId: 'chess', action: 'e4' },
    { gameId: 'hnefatafl', action: { from: 56, to: 45 } },
    { gameId: 'backgammon', action: [{ from: 0, to: 6, die: 6 }, { from: 0, to: 3, die: 3 }] },
    { gameId: 'mancala', action: 0 },
    { gameId: 'hex', action: 58 },
    { gameId: 'shogi', action: '7g7f' },
    { gameId: 'xiangqi', action: 'a3a4' }
] as const;

it.each(openings)('uses one referee for $gameId through a turn, recovery, resignation and rematch', ({ gameId, action }) => {
    using rolls = mockDice([3, 6, 2, 2, 6, 1]);
    const night = new GameNight({ ...table, gameId, authority: 'server' });
    night.join('B');
    expect(night.read('B')).toMatchObject({ authority: 'server', ready: 1, seat: 1, match: undefined });
    night.join('A');
    const initial = night.read('A').match!;
    expect(initial.revision).toBe(0);
    const actor = gameId === 'backgammon' ? 'B' : 'A';
    const other = actor === 'A' ? 'B' : 'A';
    const command = { kind: 'turn', id: initial.id, series: '', revision: 0, action };
    night.accept(other, command);
    night.accept(actor, { ...command, action: false });
    night.accept(actor, { ...command, series: 'stale' });
    night.accept(actor, { ...command, revision: 1 });
    expect(night.read('A').match).toEqual(initial);
    night.accept(actor, command);
    night.accept(other, { ...command, kind: 'resign' });
    for (const seat of ['A', 'B']) {
        expect(night.join(seat)).toBe(true);
        expect(night.read(seat).match).toMatchObject({ id: initial.id, revision: 1 });
    }
    const accepted = night.read('A').match!;
    expect(night.read('B').match).toEqual(accepted);
    expect(accepted.history).toHaveLength(1);
    if (gameId === 'backgammon') {
        expect(accepted.position).toMatchObject({ dice: [2, 2] });
    }
    night.accept('A', { ...command, kind: 'resign', revision: 1 });
    expect(night.read('B').match?.result?.winner).toBe(1);
    for (const seat of ['A', 'B']) {
        night.accept(seat, { ...command, kind: 'rematch', revision: 2 });
    }
    const next = night.read('B');
    expect(next).toMatchObject({ authority: 'server', seat: 0, match: { revision: 0 } });
    expect(next.match!.id).not.toBe(initial.id);
});

it('binds a server classic proposal to both votes and returns to the creator for a hosted game', () => {
    const night = new GameNight(table);
    night.join('B');
    night.join('A');
    const command = { kind: 'suggest-server', id: 'result', series: '', revision: 8, game: 'chess', version: 1 };
    night.accept('A', command);
    const proposal = night.read('B').proposal!;
    expect(proposal).toMatchObject({ authority: 'server', game: 'chess', votes: 1 });
    const vote = { ...command, proposal: proposal.id };
    night.accept('B', { ...vote, kind: 'agree' });
    expect(night.read('A').authority).toBe('host');
    night.accept('B', { ...vote, kind: 'agree-server' });
    const chess = night.read('A');
    expect(chess).toMatchObject({ authority: 'server', game: 'chess', match: { revision: 0 } });
    const back = { kind: 'suggest', game: 'checkers', version: 1, id: chess.match!.id, revision: 0, series: chess.series };
    night.accept('B', back);
    expect(night.read('A').proposal).toBeUndefined();
    night.accept('A', { ...back, kind: 'resign' });
    const finished = { ...back, revision: 1 };
    night.accept('B', finished);
    const hosted = night.read('A').proposal!;
    expect(hosted.authority).toBe('host');
    night.accept('A', { ...finished, kind: 'agree-server', proposal: hosted.id });
    expect(night.read('A').game).toBe('chess');
    night.accept('A', { ...finished, kind: 'agree', proposal: hosted.id });
    expect(night.read('A')).toMatchObject({ authority: 'host', game: 'checkers', seat: 0, match: undefined });
});
