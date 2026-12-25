import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { Either } from '@shared/resilience/Either.ts';

import type { AlmSevereJudgedPhaseName, AlmSevereTimeSpan } from '../measures/alm-severe-run-record.ts';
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
    /** Every row of the recorder's `events.jsonl`. */
    readonly eventRows: readonly ApiJsonValue[];
}

/** One read of the room's sessions; the left says why it gave no answer. */
export interface AlmSevereRoomReading {
    readonly atEpochMs: number;
    readonly answer: Either<string, readonly string[]>;
}
