import { toALInboundEffectId } from '../../../../../shared/alm/inbound/al-inbound-work-entry.ts';
import type { ApiJsonObject } from '../../../../../shared/api/api-json-value.ts';
import { isNonnegativeNumber } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { isNonEmptyText } from '../../artifact-json-value-guards.ts';
import { decodeInboundObservation } from '../decode-browser-sample.ts';
import { unique } from '../rtc-answer-timing.ts';

import { measureBrowserClaim, parseBrowserClaims } from './browser-claim-event.ts';
import { measureWorker, type VolatileSample } from './measure-volatile-worker.ts';

interface Interval {
    readonly atEpochMs: number;
    readonly durationMs: number;
}

interface Admission {
    readonly at: number;
    readonly route: string;
    readonly effectId: string;
    readonly message: string;
}

/** How the RTC signals one page took in fared in its inbox. */
export interface SignalInbox {
    readonly admitted: number;
    /**
     * Those that waited in the inbox; null when the page's journal of it is missing or damaged, or holds nothing: every
     * page seen so far queued at least one other message, so an empty journal is taken for a probe that observed nothing.
     */
    readonly queued: number | null;
}

// All intervals use browser observation timestamps. Worker clocks may differ.
export class RtcInboundTimeline {
    private readonly admissions: Admission[] = [];
    private readonly committed = new Map<string, number>();
    private readonly returns = new Map<string, number[]>();
    private readonly pulls: Interval[] = [];
    private readonly drains: Interval[] = [];
    private readonly volatile: VolatileSample[] = [];
    private lastInboundAtEpochMs = 0;
    private readonly agentId: string;
    private readonly claims: ReturnType<typeof parseBrowserClaims>;

    constructor(agentId: string, journal: string | undefined) {
        this.agentId = agentId;
        this.claims = journal === undefined ? null : parseBrowserClaims(journal);
    }

    record(topic: string, data: ApiJsonObject, at: number): void {
        if (topic === 'rallar.browser.state-read') {
            if (
                data.feature === 'group' && data.operation === 'delta-apply' && data.result === 'gap-pull' &&
                isNonnegativeNumber(data.durationMs)
            ) {
                this.pulls.push({ atEpochMs: at, durationMs: data.durationMs });
            }
            return;
        }
        this.lastInboundAtEpochMs = Math.max(this.lastInboundAtEpochMs, at);
        if (data.lane === 'volatile') {
            this.volatile.push({ at, data });
            if (data.kind === 'effect-drain' && isNonnegativeNumber(data.durationMs)) {
                this.drains.push({ atEpochMs: at, durationMs: data.durationMs });
            }
        }
        const observation = decodeInboundObservation(this.agentId, data);
        if (!observation || observation.kind === 'expired') {
            return;
        }
        const { route } = observation;
        if (observation.kind === 'returned') {
            const times = this.returns.get(route) ?? [];
            times.push(at);
            this.returns.set(route, times);
            return;
        }
        this.committed.set(route, (this.committed.get(route) ?? 0) + 1);
        if (
            observation.message && isNonEmptyText(data.fromPeerId) && isNonEmptyText(data.msgId) &&
            !/\p{Cs}/u.test(data.fromPeerId) && !/\p{Cs}/u.test(data.msgId)
        ) {
            const effectId = toALInboundEffectId(['dispatch', data.fromPeerId, data.msgId]);
            this.admissions.push({ at, route, effectId, message: observation.message });
        }
    }

    // Consumer events omit sender. Only a unique admission can bridge the route.
    private returnedAt({ route, at }: Admission): number | null {
        const returned = this.committed.get(route) === 1 ? unique(this.returns.get(route) ?? []) : null;
        return returned !== null && returned >= at ? returned : null;
    }

    readSignalInbox(): SignalInbox {
        const { admissions, claims } = this;
        return {
            admitted: admissions.length,
            queued: claims?.size ? admissions.filter(({ effectId }) => claims.has(effectId)).length : null
        };
    }

    measure(message: string, cleanup: number | null) {
        const admission = unique(this.admissions.filter((row) => row.message === message));
        if (!admission) {
            return null;
        }
        const { at, effectId } = admission;
        const returned = this.returnedAt(admission);
        const until = Math.min(returned ?? Infinity, cleanup ?? Infinity, this.lastInboundAtEpochMs);
        const later = this.admissions.filter((row) => row.at > at && row.at <= until);
        let firstLaterRtcConsumerReturnedAtEpochMs: number | null = null;
        for (const row of later) {
            const time = this.returnedAt(row);
            if (time !== null && time <= until) {
                firstLaterRtcConsumerReturnedAtEpochMs = Math.min(
                    firstLaterRtcConsumerReturnedAtEpochMs ?? Infinity,
                    time
                );
            }
        }
        function busy(intervals: readonly Interval[]): number {
            const ordered = intervals.toSorted((a, b) => (a.atEpochMs - a.durationMs) - (b.atEpochMs - b.durationMs));
            return measureBusy(ordered, at, until);
        }
        const uniqueEffect = this.admissions.filter((row) => row.effectId === effectId).length === 1;
        const { claimObserved, ...worker } = measureWorker(this.volatile, uniqueEffect ? effectId : null, {
            at,
            until
        });
        return {
            admittedAtEpochMs: at,
            consumerReturnedAtEpochMs: returned,
            inbound: {
                claim: uniqueEffect
                    ? measureBrowserClaim(this.claims?.get(effectId) ?? [], claimObserved || returned !== null)
                    : null,
                lastInboundAtEpochMs: this.lastInboundAtEpochMs,
                windowEndAtEpochMs: until >= at ? until : null,
                laterRtcAdmissions: later.length,
                firstLaterRtcConsumerReturnedAtEpochMs,
                gapPullBusyMs: busy(this.pulls),
                workerBusyMs: busy(this.drains),
                ...worker
            }
        };
    }
}

/** How much of `from` to `until` the intervals cover, each moment once; they come ordered by their start. */
function measureBusy(intervals: readonly Interval[], from: number, until: number): number {
    let busyMs = 0;
    let cursor = from;
    for (const { atEpochMs, durationMs } of intervals) {
        const start = atEpochMs - durationMs;
        if (start >= until) {
            break;
        }
        const end = Math.min(until, atEpochMs);
        busyMs += Math.max(0, end - Math.max(cursor, start));
        cursor = Math.max(cursor, end);
    }
    return busyMs;
}
