import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkshopRound, packStroke } from '../src/multiplayer/workshop-round.js';

test('a retried stroke is accepted once and stale commands cannot change a new board', () => {
    const round = new WorkshopRound('harbor', 'host');
    round.roster(['host', 'guest']);
    const ink = { kind: 'ink', seq: 1, epoch: 1, stroke: packStroke([{ x: 8, y: 6 }], 'chalk') };
    assert.equal(round.accept('outsider', ink), false);
    assert.equal(round.accept('guest', ink), true);
    assert.equal(round.accept('guest', ink), false);
    round.accept('guest', { kind: 'board', seq: 2, epoch: 1, board: 'train' });
    assert.equal(round.state.board, 'harbor');
    assert.equal(round.state.strokes.length, 1);
    round.accept('host', { kind: 'board', seq: 1, epoch: 1, board: 'train' });
    assert.equal(round.accept('guest', { ...ink, seq: 3 }), false);
    assert.equal(round.state.strokes.length, 0);
});

test('a solo host can release ink, and joining during editing clears readiness', () => {
    const round = new WorkshopRound('train', 'host');
    round.accept('host', { kind: 'ink', seq: 1, epoch: 1, stroke: packStroke([{ x: 1, y: 2 }], 'paint') });
    round.accept('host', { kind: 'ready', seq: 2, epoch: 1 });
    assert.equal(round.state.mode, 'running');
    round.accept('host', { kind: 'edit', seq: 3, epoch: 1 });
    round.roster(['host', 'guest']);
    round.accept('host', { kind: 'ready', seq: 4, epoch: 2 });
    round.roster(['host', 'guest', 'third']);
    assert.deepEqual(round.state.ready, []);
    assert.equal(round.state.mode, 'drawing');
});
