import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveChallenge } from '../src/challenges.js';
import { directedLayout, surpriseBoard } from '../src/game-director.js';
import { WorkshopRound } from '../src/multiplayer/workshop-round.js';

test('a new postcard always changes the objective and fits the supported layout vocabulary', () => {
    for (const previous of ['harbor', 'postcard1-orchard-0', 'postcard1-beacon-11', 'postcard1-belfry-5']) {
        for (let seed = 0; seed < 72; seed++) {
            const key = surpriseBoard(previous, seed);
            assert.ok(resolveChallenge(key));
            assert.notEqual(directedLayout(key).scene, directedLayout(previous)?.scene);
        }
    }
});

test('a completed postcard steers the next physical layout according to the outcome', () => {
    for (let entropy = 0; entropy < 24; entropy++) {
        const afterWin = directedLayout(surpriseBoard('postcard1-orchard-0', entropy, 'picked'));
        const afterMiss = directedLayout(surpriseBoard('postcard1-orchard-0', entropy, 'missed'));
        assert.equal(afterWin.scene, afterMiss.scene);
        assert.ok(afterWin.lift > afterMiss.lift);
    }
});

test('only the host can replace the board, clearing old ink and readiness at the new epoch', () => {
    const round = new WorkshopRound('train', 'host');
    round.roster(['guest', 'host']);
    round.accept('guest', { kind: 'ink', stroke: { style: 'paint', packed: [400, 200] }, seq: 1, epoch: 1 });
    round.accept('guest', { kind: 'ready', seq: 2, epoch: 1 });
    const board = 'postcard1-orchard-4';
    round.accept('guest', { kind: 'board', board, seq: 3, epoch: 1 });
    round.accept('host', { kind: 'board', board: 'postcard1-beacon-12', seq: 1, epoch: 1 });
    assert.equal(round.state.board, 'train');
    round.accept('host', { kind: 'board', board, seq: 2, epoch: 1 });
    assert.equal(round.state.board, board);
    assert.deepEqual(round.state.strokes, []);
    assert.deepEqual(round.state.ready, []);
    assert.equal(round.state.epoch, 2);
});

const drawings = [
    ['orchard', 'picked', [[-3.5,4.96],[-3.45,4.67],[-3.26,4.68],[-3.15,4.85],[1.65,3.28]]],
    ['belfry', 'rang', [[-2.1,6.8],[-1.4,6.7],[-1.4,6.9],[-2.1,6.8]]],
    ['beacon', 'lit', [[-2.44,4.65],[-1.85,4.69],[-2.44,4.73],[-1.85,4.77],[-2.44,4.81],[-1.85,4.85]]]
];
for (const [scene, success, line] of drawings) {
    test(scene + ' needs a drawing and accepts a freehand solution in every arrangement', () => {
        for (let variant = 0; variant < 12; variant++) {
            const { World, layout } = resolveChallenge('postcard1-' + scene + '-' + variant);
            const points = line.map(([x,y]) => ({ x: layout.center + layout.direction * x, y: y + layout.lift }));
            for (const strokes of [[], [{ style: 'paint', points }]]) {
                const game = new World(strokes, layout);
                for (let tick = 0; tick < 1600 && !game.result; tick++) game.step();
                assert.ok(game.result);
                assert.equal(game.result === success, strokes.length > 0, scene + ' arrangement ' + variant);
            }
        }
    });
}
