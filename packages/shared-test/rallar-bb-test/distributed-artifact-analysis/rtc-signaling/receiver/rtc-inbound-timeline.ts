import type { ApiJsonObject } from '../../../../../shared/api/api-json-value.ts';
import { decodeInboundObservation } from '../decode-browser-sample.ts';
import { unique } from '../rtc-answer-timing.ts';

interface Admission {
    readonly at: number;
    readonly route: string;
    readonly message: string | undefined;
}

/** How many of the RTC signals one page took in it handed to their connection in the turn they arrived (D1424). */
export interface SignalHandOvers {
    readonly admitted: number;
    /** Those whose callback the page reports as returned. It reports that of a direct message only, of a queued one never. */
    readonly handedOver: number;
}

/** The RTC signals one page took in, on the page's own clock. */
export class RtcInboundTimeline {
    private readonly admissions: Admission[] = [];
    private readonly committed = new Map<string, number>();
    private readonly returns = new Map<string, number[]>();
    private readonly agentId: string;

    constructor(agentId: string) {
        this.agentId = agentId;
    }

    record(data: ApiJsonObject, at: number): void {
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
        this.admissions.push({ at, route, message: observation.message });
    }

    // Consumer events omit sender. Only a unique admission can bridge the route.
    private returnedAt({ route, at }: Admission): number | null {
        const returned = this.committed.get(route) === 1 ? unique(this.returns.get(route) ?? []) : null;
        return returned !== null && returned >= at ? returned : null;
    }

    readHandOvers(): SignalHandOvers {
        return {
            admitted: this.admissions.length,
            handedOver: this.admissions.filter((admission) => this.returnedAt(admission) !== null).length
        };
    }

    measure(message: string) {
        const admission = unique(this.admissions.filter((row) => row.message === message));
        return admission && { admittedAtEpochMs: admission.at, consumerReturnedAtEpochMs: this.returnedAt(admission) };
    }
}
