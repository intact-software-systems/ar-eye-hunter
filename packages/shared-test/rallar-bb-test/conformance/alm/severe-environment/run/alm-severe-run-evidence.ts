import type { ALOutboundLinkEstimates } from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { Either } from '@shared/resilience/Either.ts';
import type { GroupFormationWsLiveResendCounts } from '@shared/rtc/group-formation-metrics.ts';

import type { AlmSevereJudgedPhaseName, AlmSevereTimeSpan } from '../measures/alm-severe-run-record.ts';
import type { AlmSeverePhaseTraffic } from './alm-severe-phase-traffic.ts';
import type { AlmSeverePlayerRole } from './create-alm-severe-stream-recipes.ts';

/** What one run left, before any of it is judged: every time is epoch milliseconds on the machine's one wall clock. */
export interface AlmSevereRunEvidence {
    /** As the relays applied them; the judging tail ends where the first page's recording does. */
    readonly phases: Readonly<Record<AlmSevereJudgedPhaseName, AlmSevereTimeSpan>>;
    readonly networkReturnedAtEpochMs: number;
    /** As the relays applied them, in order. */
    readonly stalls: readonly AlmSevereTimeSpan[];
    /** The players and the agents that ran their recipes. */
    readonly agentIds: Readonly<Record<AlmSeverePlayerRole, string>>;
    /** In the order they were read. */
    readonly roomReadings: readonly AlmSevereRoomReading[];
    /** One per page and judged phase, by phase. */
    readonly linkEstimates: readonly AlmSevereLinkEstimateReading[];
    /** One per phase, from the set-up to the tail. */
    readonly serverResends: readonly AlmSevereServerResendReading[];
    /** Every row of the recorder's `events.jsonl`. */
    readonly eventRows: readonly ApiJsonValue[];
}

/** One read of the room's sessions; the left says why it gave no answer. */
export interface AlmSevereRoomReading {
    readonly atEpochMs: number;
    readonly answer: Either<string, readonly string[]>;
}

/** What one page answered of its link estimates as the phase ended. */
export interface AlmSevereLinkEstimateReading {
    readonly phase: AlmSevereJudgedPhaseName;
    readonly playerId: AlmSeverePlayerRole;
    /** When the harness had the answer. */
    readonly atEpochMs: number;
    readonly answer:
        | Readonly<{ kind: 'read'; figures: ALOutboundLinkEstimates.Figures; }>
        /** The page answered that it has no connection, and so no estimates. */
        | Readonly<{ kind: 'not-connected'; }>
        | Readonly<{ kind: 'failed'; reason: string; }>;
}

/** The copies the server published again by itself, which no sender sees. */
export type AlmSevereServerResendCounts = Pick<GroupFormationWsLiveResendCounts, 'republished' | 'recipientsResent'>;

/** What the API process had counted since it started, as the phase ended. */
export interface AlmSevereServerResendReading {
    readonly phase: AlmSeverePhaseTraffic['phase'];
    /** When the harness had the answer. */
    readonly atEpochMs: number;
    readonly answer:
        | Readonly<{ kind: 'read'; counts: AlmSevereServerResendCounts; }>
        | Readonly<{ kind: 'failed'; reason: string; }>;
}
