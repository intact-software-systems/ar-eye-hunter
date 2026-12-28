import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import { decodeFiniteNumber, decodeRecord, decodeText } from '../../../../../runtime/decode-runtime-result-values.ts';

import type { PublicationWorkloadReplicaFault } from './decode-publication-workload-replica-fault.ts';

/** When the fault stopped and started its replica and when that replica answered again, on the API host's clock. */
export interface PublicationWorkloadStoppedReplica {
    readonly unit: string;
    readonly stopRequestedAtEpochMs: number;
    readonly stoppedAtEpochMs: number;
    readonly startedAtEpochMs: number;
    /** `null` where the replica was started and did not answer within the fault's health wait. */
    readonly healthyAtEpochMs: number | null;
}

/**
 * The record `scripts/hosted-rallar/controller/18-fault-api-replica.sh` writes of the planned fault. The left says why
 * it shows no replica that was stopped and started as planned.
 */
export function decodePublicationWorkloadReplicaFaultRecord(
    value: ApiJsonValue,
    planned: PublicationWorkloadReplicaFault
): Either<readonly string[], PublicationWorkloadStoppedReplica> {
    const record = decodeRecord(value);
    const outcome = decodeText(record.outcome);
    if (outcome !== 'recovered' && outcome !== 'unhealthy') {
        return Either.ofLeft([
            outcome === undefined ? 'the fault\'s record states no outcome' : `the fault's record says ${outcome}`
        ]);
    }
    if (record.unit !== planned.unit || record.holdSeconds !== planned.holdSeconds) {
        return Either.ofLeft([
            `the fault's record is of ${String(record.unit)}, held down for ${String(record.holdSeconds)} s, and the ` +
            `manifest names ${planned.unit}, held down for ${planned.holdSeconds} s`
        ]);
    }
    const stopRequestedAtEpochMs = decodeFiniteNumber(record.stopRequestedAtEpochMs);
    const stoppedAtEpochMs = decodeFiniteNumber(record.stoppedAtEpochMs);
    const startedAtEpochMs = decodeFiniteNumber(record.startedAtEpochMs);
    const healthyAtEpochMs = outcome === 'unhealthy' ? null : decodeFiniteNumber(record.healthyAtEpochMs);
    if (
        stopRequestedAtEpochMs === undefined || stoppedAtEpochMs === undefined || startedAtEpochMs === undefined ||
        healthyAtEpochMs === undefined
    ) {
        const times = { stopRequestedAtEpochMs, stoppedAtEpochMs, startedAtEpochMs, healthyAtEpochMs };
        return Either.ofLeft(
            Object.entries(times).flatMap(([name, atEpochMs]) =>
                atEpochMs === undefined ? [`the fault's record states no ${name}`] : []
            )
        );
    }
    return Either.ofRight({
        unit: planned.unit,
        stopRequestedAtEpochMs,
        stoppedAtEpochMs,
        startedAtEpochMs,
        healthyAtEpochMs
    });
}
