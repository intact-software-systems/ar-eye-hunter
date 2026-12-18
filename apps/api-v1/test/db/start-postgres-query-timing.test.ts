import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { tracingChannel } from 'node:diagnostics_channel';

import { createApiV1BackgroundTaskLifecycle } from '../../src/composition/api-v1-background-task-lifecycle.ts';
import { startPostgresQueryTiming } from '../../src/db/start-postgres-query-timing.ts';
import { createRuntimeStateExpiryLifecycle } from '../../src/services/runtime-state-expiry-startup.ts';

test('overlapping relays count only their own completed query phases, even when another context receives the reply', async () => {
    const backgroundTasks = createApiV1BackgroundTaskLifecycle({ runtimeStateExpiry: createRuntimeStateExpiryLifecycle() });
    const timing = startPostgresQueryTiming(backgroundTasks);
    const channel = tracingChannel('postgres:query');
    const read = { queued: 1, sent: 6, firstByte: 15, complete: 17, query: 'private', result: ['private'] };
    const notify = { queued: 6, sent: 7, firstByte: 9, complete: 10 };
    const unrelated = { queued: 1, sent: 100, firstByte: 200, complete: 300 };
    const done = Promise.withResolvers<void>();
    try {
        channel.start.publish(unrelated);
        const local = timing.run(async () => {
            channel.start.publish(read);
            await done.promise;
            return timing.getDetails();
        });
        const remote = await timing.run(async () => {
            channel.start.publish(notify);
            channel.asyncEnd.publish(unrelated);
            channel.asyncEnd.publish(read);
            channel.asyncEnd.publish(notify);
            const second = { queued: 11, sent: 13, firstByte: 16, complete: 20 };
            channel.start.publish(second);
            channel.asyncEnd.publish(second);
            return timing.getDetails();
        });
        done.resolve();
        assert.deepEqual(await local, { queryCount: 1, queryPreSendMs: 5, queryResponseMs: 9, queryCompletionMs: 2 });
        assert.deepEqual(remote, { queryCount: 2, queryPreSendMs: 3, queryResponseMs: 5, queryCompletionMs: 5 });
        assert.equal(timing.getDetails(), undefined);
    }
    finally {
        await backgroundTasks.stop();
    }
    await timing.run(async () => {
        channel.start.publish(read);
        channel.asyncEnd.publish(read);
        assert.equal(timing.getDetails(), undefined);
    });
});

test('missing or out-of-order query timestamps stay unmeasured and relay failures propagate unchanged', async () => {
    const backgroundTasks = createApiV1BackgroundTaskLifecycle({ runtimeStateExpiry: createRuntimeStateExpiryLifecycle() });
    const timing = startPostgresQueryTiming(backgroundTasks);
    const channel = tracingChannel('postgres:query');
    const failure = new Error('connection failed');
    try {
        await assert.rejects(
            timing.run(async () => {
                for (const sent of [null, 20, NaN]) {
                    const trace = { queued: 1, sent, firstByte: 2, complete: 4 };
                    channel.start.publish(trace);
                    channel.asyncEnd.publish(trace);
                }
                assert.equal(timing.getDetails(), undefined);
                throw failure;
            }),
            (error) => error === failure
        );
    }
    finally {
        await backgroundTasks.stop();
    }
});
