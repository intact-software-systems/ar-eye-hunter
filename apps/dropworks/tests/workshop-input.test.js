import assert from 'node:assert/strict';
import { test } from 'vitest';
import { WorkshopInput } from '../src/multiplayer/workshop-input.js';

test('a cancelled queued pointer uses no reservation, and Ready waits for the first finish', async () => {
    const finish = Promise.withResolvers();
    const events = [];
    const input = new WorkshopInput(async id => events.push(['reserve', id]), async (id, ink) => {
        events.push(['finish', id, ink]);
        await finish.promise;
    }, () => {}, error => assert.fail(error));
    const first = input.beginStroke();
    const committed = input.endStroke('ink', first);
    await first.granted;
    const cancelled = input.beginStroke();
    const cancellation = input.endStroke(null, cancelled);
    await input.act('ready', async () => events.push(['ready']));
    assert.deepEqual(events, [['reserve', first.strokeId], ['finish', first.strokeId, 'ink']]);
    finish.resolve();
    await Promise.all([committed, cancellation]);
    await input.act('ready', async () => events.push(['ready']));
    assert.equal(input.pending, null);
    assert.deepEqual(events, [['reserve', first.strokeId], ['finish', first.strokeId, 'ink'], ['ready']]);
});
