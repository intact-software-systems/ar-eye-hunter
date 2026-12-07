import assert from 'node:assert/strict';
import { test } from 'vitest';
import { WorkshopRound } from '../src/multiplayer/workshop-round.js';

const drawing = { attempt: 1, sequence: 7, strokes: [{ owner: 'alice' }], reservations: [], frozen: false };

test('keep drawing can precede the last vote and a departed guest retains their ink', () => {
    const round = new WorkshopRound('drawbridge', 'host');
    round.roster(['host', 'guest']);
    round.vote('host', true, 7, drawing);
    round.vote('host', false, 7, drawing);
    round.vote('guest', true, 7, drawing);
    assert.equal(round.canFreeze(drawing), false);
    round.vote('host', true, 7, drawing);
    round.roster(['host']);
    assert.equal(round.canFreeze(drawing), true);
    assert.deepEqual(round.state.ready, ['host']);
    round.freeze({ ...drawing, frozen: true, sequence: 9, frozenSequence: 8 });
    round.vote('host', false, 7, drawing);
    assert.equal(round.state.mode, 'running');
    assert.equal(round.state.frozenSequence, 8);
});

test('ready waits for committed ink, attempt membership and pending reservations', () => {
    const round = new WorkshopRound('drawbridge', 'host');
    round.vote('guest', true, 7, drawing);
    round.vote('host', true, 8, drawing);
    round.vote('host', true, 7, { ...drawing, reservations: [{ sessionId: 'host' }] });
    assert.deepEqual(round.state.ready, []);
    round.vote('host', true, 7, drawing);
    assert.equal(round.canFreeze({ ...drawing, reservations: [{}] }), false);
});

test('a player can retract Ready after another player undoes the last stroke', () => {
    const round = new WorkshopRound('train', 'host');
    round.vote('host', true, 7, drawing);
    round.vote('host', false, 8, { ...drawing, sequence: 8, strokes: [] });
    assert.deepEqual(round.state.ready, []);
});
