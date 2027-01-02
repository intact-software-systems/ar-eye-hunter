import { expect, it } from 'vitest';

import { GameNight } from '../server/game-night.ts';
import { checkersGame } from '../src/games.ts';

it('requires the same completed match, game version and unanimous votes to change titles', () => {
    const night = new GameNight({ groupId: 'table', principalId: 'A', owner: 'A', gameId: 'ludo', version: 1, count: 4 });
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

const table = { groupId: 'table', principalId: 'B', owner: 'A', gameId: 'reversi', version: 1, count: 2 };

it.each([{ count: 3 }, { gameId: 'unknown' }, { version: 2 }, { gameId: checkersGame.id, version: checkersGame.version }])(
    'rejects unsupported admission %j',
    (change) => {
        expect(() => new GameNight({ ...table, ...change })).toThrow(RangeError);
    }
);

it('reserves the owner slot and requires both peers to confirm the exact same result', () => {
    const night = new GameNight(table);
    expect(night.join('B')).toBe(true);
    expect(night.join('C')).toBe(false);
    expect(night.read('B')).toMatchObject({ seat: 1, ready: 1 });
    const command = { kind: 'suggest', game: 'battleship', version: 1, series: '', id: 'reversi-result', revision: 8 };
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
    const back = { ...command, game: 'reversi', series: next.series, id: next.match!.id, revision: 1 };
    night.accept('A', back);
    night.accept('B', { ...back, kind: 'agree', proposal: night.read('B').proposal!.id });
    expect(night.read('B')).toMatchObject({ game: 'reversi', seat: 1, ready: 2, match: undefined });
    night.accept('B', command);
    expect(night.read('B').proposal).toBeUndefined();
});

it('holds a rematch vote during a proposal and permits declining even with a stale result', () => {
    const night = new GameNight({ ...table, gameId: 'ludo' });
    night.join('A');
    night.join('B');
    const id = night.read('A').match!.id;
    night.accept('A', { kind: 'resign', id, revision: 0 });
    const rematch = { kind: 'rematch', id, revision: 1 };
    night.accept('A', rematch);
    night.accept('B', { ...rematch, series: '', kind: 'suggest', game: 'reversi', version: 1 });
    const proposal = night.read('A').proposal!.id;
    night.accept('B', rematch);
    expect(night.read('B').match?.id).toBe(id);
    night.accept('A', { kind: 'decline', proposal, series: '', id: 'old', revision: 0 });
    night.accept('B', rematch);
    expect(night.read('B').match?.id).not.toBe(id);
});
