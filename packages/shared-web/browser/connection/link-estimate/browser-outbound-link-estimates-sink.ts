import type { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import type { ALDeliverySettlement, ALDeliverySettlementSink } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundRuntimeDiagnosticsSink } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    AL_LINK_ESTIMATE_GAINS,
    AL_LINK_ESTIMATE_IDLE_AFTER_MS,
    AL_LINK_ESTIMATE_MAX_OPEN_MESSAGES,
    AL_LINK_ESTIMATE_MAX_RTC_PATHS,
    AL_LINK_ESTIMATE_OPEN_MESSAGE_MAX_AGE_MS,
    ALOutboundLinkEstimates
} from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';
import { toError } from '@shared/resilience/to-error.ts';

export namespace BrowserOutboundLinkEstimatesSink {
    export interface Input {
        readonly diagnostics: ALOutboundRuntimeDiagnosticsSink;
        readonly settlements: BrowserDeliverySettlements.Carriers;
        /** The page's monotonic clock: a settlement's own `atMs` steps with the server clock, so no latency reads it. */
        readonly nowMonotonicMs: () => number;
    }
}

/**
 * One connect's outbound diagnostics port and settlement sinks with its link estimates measured in front of them.
 * It observes only: every event goes on to the sink behind it unchanged, whatever the measurement does, so no
 * send's outcome depends on an estimate. It owns the clock the estimates are stamped with, so it passes them finite
 * instants alone: a settlement the clock stamps with none is handed on and not recorded, and a read the clock gives
 * none for is taken at the last finite instant the clock stated, 0 before any.
 */
export class BrowserOutboundLinkEstimatesSink {
    public readonly diagnostics: ALOutboundRuntimeDiagnosticsSink;
    public readonly settlements: BrowserDeliverySettlements.Carriers;
    private readonly nowMonotonicMs: () => number;
    private lastFiniteMonotonicMs = 0;
    private recordingFailureReported = false;
    private readonly estimates = new ALOutboundLinkEstimates({
        maxOpenMessages: AL_LINK_ESTIMATE_MAX_OPEN_MESSAGES,
        openMessageMaxAgeMs: AL_LINK_ESTIMATE_OPEN_MESSAGE_MAX_AGE_MS,
        maxRtcPaths: AL_LINK_ESTIMATE_MAX_RTC_PATHS,
        idleAfterMs: AL_LINK_ESTIMATE_IDLE_AFTER_MS,
        gains: AL_LINK_ESTIMATE_GAINS
    });

    public constructor(input: BrowserOutboundLinkEstimatesSink.Input) {
        this.nowMonotonicMs = input.nowMonotonicMs;
        this.diagnostics = (event) => {
            this.observe(() => this.estimates.recordDiagnostic(event));
            input.diagnostics(event);
        };
        this.settlements = {
            ws: this.toMeasuredSettlementSink(input.settlements.ws),
            rtc: this.toMeasuredSettlementSink(input.settlements.rtc)
        };
    }

    public readReport(): ALOutboundLinkEstimates.Figures {
        return this.estimates.readFigures(this.readFiniteMonotonicMs() ?? this.lastFiniteMonotonicMs);
    }

    private toMeasuredSettlementSink(wrapped: ALDeliverySettlementSink): ALDeliverySettlementSink {
        return (settlement) => {
            this.observe(() => this.recordSettlement(settlement));
            wrapped(settlement);
        };
    }

    private recordSettlement(settlement: ALDeliverySettlement): void {
        const atMonotonicMs = this.readFiniteMonotonicMs();
        if (atMonotonicMs === undefined) {
            this.reportRecordingFailure(new Error('The monotonic clock stated no finite instant'));
            return;
        }
        this.estimates.recordSettlement(settlement, atMonotonicMs);
    }

    /** The clock's instant, remembered as the last finite one; `undefined` when it is not finite. */
    private readFiniteMonotonicMs(): number | undefined {
        const atMonotonicMs = this.nowMonotonicMs();
        if (!Number.isFinite(atMonotonicMs)) {
            return undefined;
        }
        this.lastFiniteMonotonicMs = atMonotonicMs;
        return atMonotonicMs;
    }

    /** A settlement sink that throws fails the send that stated it, so a failed measurement is reported and dropped. */
    private observe(record: () => void): void {
        try {
            record();
        }
        catch (error) {
            this.reportRecordingFailure(toError(error));
        }
    }

    /** Only the first failure of the connect is reported: a clock that fails does so at every settlement. */
    private reportRecordingFailure(cause: Error): void {
        if (this.recordingFailureReported) {
            return;
        }
        this.recordingFailureReported = true;
        console.error('AL outbound link estimate failed to record an observation', cause);
    }
}
