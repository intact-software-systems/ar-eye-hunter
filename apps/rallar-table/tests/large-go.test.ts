import {
    describe,
    expect,
    it
} from 'vitest';

import { createReferee } from '../server/create-referee.ts';
import { computeArea } from '../src/go/area.ts';
import { chooseTurn } from '../src/go/choose-turn.ts';
import {
    definitionFor,
    go,
    type Action,
    type Position
} from '../src/go/go.ts';
import { computeGroup, toBoardKey } from '../src/go/stones.ts';

describe.each([{
    gameId: 'go-13',
    size: 13,
    coordinates: ['Black · A13', 'Black · J13', 'Black · N13', 'Black · G7', 'Black · A1', 'Black · N1'],
    area: { black: 26, white: 33.5, neutral: 117 },
    score: 'Black 169 · White 7.5 · Black by 161.5'
}, {
    gameId: 'go-19',
    size: 19,
    coordinates: ['Black · A19', 'Black · J19', 'Black · T19', 'Black · K10', 'Black · A1', 'Black · T1'],
    area: { black: 38, white: 45.5, neutral: 285 },
    score: 'Black 361 · White 7.5 · Black by 353.5'
}])('$gameId', ({ gameId, size, coordinates, area, score }) => {
    const corner = size * size - 1;
    const west = corner - 1;
    const north = corner - size;
    const player = { gameId, version: 1, count: 2, groupId: 'club', principalId: 'a', owner: 'a' };
    const game = definitionFor(gameId);
    const rules = game.rules(2);

    function play(actions: readonly Action[], start?: Position) {
        let position = start ?? rules.initial();
        for (const action of actions) {
            const move = rules.apply(position, action);
            expect(move.left, String(action)).toBeUndefined();
            position = move.right!;
        }
        return position;
    }

    it('selects a referee by exact identity and keeps the board size on rematch', () => {
        expect(createReferee({ ...player, gameId: 'go-12' })).toBeUndefined();
        expect(createReferee({ ...player, count: 3 })).toBeUndefined();
        expect(createReferee({ ...player, version: 2 })).toBeUndefined();
        const referee = createReferee(player);
        expect(referee).toBeDefined();
        referee!.join('a');
        referee!.join('b');
        const id = referee!.read('a').match!.id;
        referee!.accept('a', { kind: 'turn', id, revision: 0, action: size * size });
        referee!.accept('a', { kind: 'turn', id, revision: 0, action: corner });
        expect(referee!.read('b').match).toMatchObject({ revision: 1, history: [coordinates[5]] });
        referee!.accept('a', { kind: 'resign', id, revision: 1 });
        for (const actor of ['a', 'b']) {
            referee!.accept(actor, { kind: 'rematch', id, revision: 2 });
        }
        const rematch = referee!.read('b');
        expect(rematch.seat).toBe(0);
        expect(rematch.match!.id).not.toBe(id);
        expect(rematch.match!.position).toMatchObject({ board: Array(size * size).fill(null) });
    });

    it('refuses a different size before a placement or pass and describes corners, centre and the skipped I file', () => {
        const small = go.rules(2);
        expect(small.apply(rules.initial(), 'pass').left).toBeDefined();
        expect(rules.apply(small.initial(), 0).left).toBeDefined();
        expect(go.isAction(81)).toBe(false);
        expect(game.isAction(81)).toBe(true);
        for (const action of [-1, size * size, 1.5, '81']) {
            expect(game.isAction(action)).toBe(false);
        }
        const points = [0, 8, size - 1, corner / 2, corner - size + 1, corner];
        expect(points.map((point) => rules.describe(point, rules.initial()))).toEqual(coordinates);
    });

    it('keeps opposite edges disconnected and enforces last-liberty capture, suicide and superko after a dispute', () => {
        const edges = play([size - 1, 0, size]);
        expect(computeGroup(edges.board, size - 1).liberties).toBe(2);
        const surrounded = play([west, 0, north]);
        expect(rules.apply(surrounded, corner).left).toContain('Suicide');
        const ko = play([west - 1, west, north - 1, north, corner]);
        expect(ko.board[west]).toBeNull();
        const resumed = play(['pass', 'pass', 'resume'], ko);
        expect(resumed).toEqual(ko);
        expect(rules.apply(resumed, west).left).toContain('Superko');
        expect(play([0, 1, west], resumed).board[corner]).toBeNull();
    });

    it('counts shared regions as neutral, requires renewed approval after a change and clears disputed marks', () => {
        const walls = Array.from({ length: size }, (_, row) => [row * size + 1, row * size + size - 2]).flat();
        const review = play([...walls, 'pass', 'pass']);
        expect(computeArea(review)).toMatchObject(area);
        const marked = play(['agree', west, 'agree'], review);
        expect(marked.result).toBeUndefined();
        expect(marked.dead).toHaveLength(size);
        expect(chooseTurn(marked, 'Hard', 0)).toBe('resume');
        expect(play(['resume'], marked)).toEqual({ ...review, passes: 0, side: 1 });
        expect(play(['agree'], marked).result).toEqual({ winner: 0, reason: score });
    });

    it.each(['Medium', 'Hard'] as const)('takes a corner capture past the ninth row at %s', (level) => {
        expect(chooseTurn(play([west, corner, 0, 1]), level, 0)).toBe(north);
    });

    it.each(['Easy', 'Medium', 'Hard'] as const)('plays both seats to a score at %s', (level) => {
        let position = rules.initial();
        for (let turn = 0; turn < 1000 && !position.result; turn++) {
            const action = chooseTurn(structuredClone(position), level, (turn * 0.618) % 1)!;
            expect(game.isAction(action)).toBe(true);
            position = play([action], position);
        }

        expect(position.result?.reason).toContain(' by ');
    });
});

it('keeps every colour and empty point distinct in a compact full-board superko history', () => {
    const board = definitionFor('go-19').rules(2).initial().board;
    const cells = [null, 0, 1] as const;
    let positions = [board];
    for (const point of [0, 1, 2, 3, 360]) {
        positions = positions.flatMap((position) => cells.map((stone) => position.with(point, stone)));
    }
    const keys = positions.map(toBoardKey);
    expect(new Set(keys).size).toBe(243);
    expect(JSON.stringify(keys).length).toBeLessThan(positions.length * board.length / 3);
});
