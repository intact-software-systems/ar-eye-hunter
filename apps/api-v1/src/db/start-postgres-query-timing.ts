import { AsyncLocalStorage } from 'node:async_hooks';
import { tracingChannel, type ChannelListener } from 'node:diagnostics_channel';

import type { RtcSignalingQueryTiming } from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import type { RtcSignalingQueryDetails } from '@shared/webrtc/rtc-signaling-diagnostics.ts';

import type { ApiV1BackgroundTaskLifecycle } from '../composition/api-v1-background-task-lifecycle.ts';

interface RelayQueryTotals {
    details: RtcSignalingQueryDetails | undefined;
}

/**
 * postgres.js starts a query in its caller's context but the reply can arrive on a socket shared with other relays.
 * Keep only the trace's identity as a weak key. No SQL, parameters, results or connection metadata enter the totals.
 */
export function startPostgresQueryTiming(backgroundTasks: ApiV1BackgroundTaskLifecycle): RtcSignalingQueryTiming {
    const relay = new AsyncLocalStorage<RelayQueryTotals>();
    const owner = new WeakMap<object, RelayQueryTotals>();
    const channel = tracingChannel('postgres:query');
    const start: ChannelListener = (trace) => {
        const totals = relay.getStore();
        if (totals && typeof trace === 'object' && trace !== null) {
            owner.set(trace, totals);
        }
    };
    const finish: ChannelListener = (trace) => {
        if (typeof trace !== 'object' || trace === null) {
            return;
        }
        const totals = owner.get(trace);
        if (totals) {
            owner.delete(trace);
            totals.details = computeQueryTotals(trace, totals.details);
        }
    };
    backgroundTasks.register(() => {
        channel.start.unsubscribe(start);
        channel.asyncEnd.unsubscribe(finish);
        relay.disable();
    });
    channel.start.subscribe(start);
    channel.asyncEnd.subscribe(finish);
    return {
        run: (action) => relay.run({ details: undefined }, action),
        getDetails: () => relay.getStore()?.details
    };
}

/** Pre-send time includes waiting for a pooled connection. A response also includes network and scheduling delays. */
function computeQueryTotals(
    trace: object,
    previous: RtcSignalingQueryDetails | undefined
): RtcSignalingQueryDetails | undefined {
    if (!('queued' in trace && 'sent' in trace && 'firstByte' in trace && 'complete' in trace)) {
        return previous;
    }
    const { queued, sent, firstByte, complete } = trace;
    if (
        typeof queued !== 'number' || typeof sent !== 'number' || typeof firstByte !== 'number' ||
        typeof complete !== 'number' ||
        !(0 <= queued && queued <= sent && sent <= firstByte && firstByte <= complete && Number.isFinite(complete))
    ) {
        return previous;
    }
    return {
        queryCount: (previous?.queryCount ?? 0) + 1,
        queryPreSendMs: (previous?.queryPreSendMs ?? 0) + (sent - queued),
        queryResponseMs: (previous?.queryResponseMs ?? 0) + (firstByte - sent),
        queryCompletionMs: (previous?.queryCompletionMs ?? 0) + (complete - firstByte)
    };
}
