import type { ALVolatileInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type {
    ALInboundQueueTiming,
    ALInboundRuntimeDiagnosticsEvent,
    ALInboundRuntimeDiagnosticsSink
} from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { toALInboundWorkKey } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { EntityStatus, toKeyAsString } from '@shared/queuebox/ResourceEntry.ts';
import { RTC_SIGNALING_STAGES } from '@shared/webrtc/rtc-signaling-diagnostics.ts';

import { recordRallarTiming, type RallarTimingSink } from './timing.ts';

interface UnclaimedSignal {
    readonly event: ALInboundQueueTiming;
    readonly queuedAtMs: number;
}

interface RtcSignalingQueueTimingInput {
    readonly sink: RallarTimingSink;
    readonly publisherId: string;
    readonly stores: ALVolatileInboundRuntimeStores | undefined;
    readonly nowMs: () => number;
}

export function createRtcSignalingQueueTiming(
    { sink, publisherId, stores, nowMs }: RtcSignalingQueueTimingInput
): ALInboundRuntimeDiagnosticsSink {
    const queue = stores?.workQueue;
    const pending = new Map<string, UnclaimedSignal>();
    const dispatches = new Map<string, string>();
    // The volatile queue owns this observer for its lifetime. Stop tracking on the first reservation,
    // even if delivery later retries. A claimed row's own worker reports any subsequent expiration.
    if (queue instanceof InMemoryQueueBox) {
        queue.onChangeDo((key) => {
            const queued = pending.get(key);
            if (!queued) {
                return;
            }
            const current = queue.peek(key);
            if (current?.status === EntityStatus.NEW) {
                return;
            }
            pending.delete(key);
            const now = nowMs();
            if (!current && now >= queued.event.expiresAtMs) {
                emit(queued.event, 'expired-unclaimed', Math.max(0, now - queued.queuedAtMs));
            }
        });
    }
    function record(event: ALInboundRuntimeDiagnosticsEvent): void {
        if (event.kind === 'dispatch-decision' && event.lane === 'volatile' && event.typeId !== null) {
            dispatches.set(event.effectId, event.typeId);
            return;
        }
        if (event.kind === 'effect-drain' && event.lane === 'volatile') {
            // Join only the effects this completed batch actually ran. A thrown batch has no drain.
            let signalDispatches = 0;
            let otherDispatches = 0;
            for (const id of event.claimedEffectIds) {
                const type = dispatches.get(id);
                if (type === AppTopics.rtcSignaling) {
                    signalDispatches++;
                }
                else if (type !== undefined) {
                    otherDispatches++;
                }
            }
            dispatches.clear();
            recordRallarTiming({
                sink,
                event: {
                    component: 'ws-volatile-worker',
                    operation: event.kind,
                    details: {
                        publisherId,
                        claimedCount: event.claimedCount,
                        completedCount: event.completedCount,
                        rescheduledCount: event.rescheduledCount,
                        rejectedCount: event.rejectedCount,
                        selectionDurationMs: event.selectionDurationMs,
                        claimDurationMs: event.claimDurationMs,
                        runDurationMs: event.runDurationMs,
                        releaseDurationMs: event.releaseDurationMs,
                        queueWaitMs: event.queueWaitMs,
                        deferredCount: event.deferred.length,
                        signalDispatches,
                        otherDispatches
                    }
                },
                status: 'ok',
                durationMs: event.durationMs
            });
            return;
        }
        if (event.kind !== 'queue-timing' || !RTC_SIGNALING_STAGES.queue.some((stage) => stage === event.stage)) {
            return;
        }
        if (event.stage === 'queued' && stores && queue instanceof InMemoryQueueBox) {
            const key = toKeyAsString(toALInboundWorkKey(stores.admissionStore.namespace, event.effectId));
            const row = queue.peek(key);
            if (row?.status === EntityStatus.NEW) {
                const expiresAtMs = row.audit.expiryTs.epochMilliseconds;
                pending.set(key, { event: { ...event, expiresAtMs }, queuedAtMs: nowMs() });
            }
        }
        emit(event, event.stage, event.queueAgeMs);
    }
    function emit(event: ALInboundQueueTiming, operation: string, queueAgeMs: number): void {
        const { senderId, msgId, expiresAtMs } = event;
        recordRallarTiming({
            sink,
            event: {
                component: 'rtc-signaling-queue',
                operation,
                traceId: event.traceId,
                details: { senderId, msgId, publisherId, queueAgeMs, expiresAtMs }
            },
            status: 'ok',
            durationMs: queueAgeMs
        });
    }
    return Object.assign(record, { queueTimingTypeId: AppTopics.rtcSignaling });
}
