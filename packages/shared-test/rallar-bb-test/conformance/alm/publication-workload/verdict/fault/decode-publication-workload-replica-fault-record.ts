import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

import { decodeFiniteNumber, decodeRecord, decodeText } from '../../../../../runtime/decode-runtime-result-values.ts';

import type { PublicationWorkloadReplicaFault } from './decode-publication-workload-replica-fault.ts';

/** When the fault stopped its replica and when that replica answered again, on the API host's clock. */
export interface PublicationWorkloadRecoveredReplica {
    readonly unit: string;
    readonly stopRequestedAtEpochMs: number;
    readonly stoppedAtEpochMs: number;
    readonly startedAtEpochMs: number;
    readonly healthyAtEpochMs: number;
}

/**
 * The record `scripts/hosted-rallar/controller/18-fault-api-replica.sh` writes of the planned fault. The left says why
 * it shows no replica that was stopped as planned and recovered.
 */
export function decodePublicationWorkloadReplicaFaultRecord(
    value: ApiJsonValue,
    planned: PublicationWorkloadReplicaFault
): Either<readonly string[], PublicationWorkloadRecoveredReplica> {
    const record = decodeRecord(value);
    if (record.outcome !== 'recovered') {
        const outcome = decodeText(record.outcome);
        return Either.ofLeft([
            outcome === undefined
                ? 'the fault\'s record states no outcome'
                : `the fault's record says ${outcome}, not recovered`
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
    const healthyAtEpochMs = decodeFiniteNumber(record.healthyAtEpochMs);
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
