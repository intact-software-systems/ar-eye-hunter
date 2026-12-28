import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Either } from '@shared/resilience/Either.ts';

/** What one direction of one network path does to the units it carries; which units depends on the seed alone. */
export interface NetworkImpairment {
    /** The fixed one-way delay. */
    readonly latencyMs: number;
    /** Each unit is delayed further by a seeded amount between 0 and this. */
    readonly jitterMs: number;
    /** The share of units lost on the way, in [0, 1). */
    readonly lossRatio: number;
    readonly bytesPerSecond: number | 'uncapped';
    /** The backlog behind the cap the path holds before it drops a unit that can be dropped. */
    readonly queueLimitMs: number | 'unbounded';
    /** An integer from 0 to 4,294,967,295. */
    readonly seed: number;
}

/** A network that adds nothing: every unit is passed on as it arrives. */
export const UNIMPAIRED_NETWORK: NetworkImpairment = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 0
};

/** An impairment as it arrives from outside the program: any field may be missing or hold another JSON value. */
export type NetworkImpairmentCandidate = Partial<Record<keyof NetworkImpairment, ApiJsonValue>>;

/** The seeded generator reads a seed's low 32 bits, so a seed beyond them would repeat another seed's schedule. */
const SEED_COUNT = 2 ** 32;
const NETWORK_IMPAIRMENT_FIELDS = ['latencyMs', 'jitterMs', 'lossRatio', 'bytesPerSecond', 'queueLimitMs', 'seed'];

/** Every issue of a candidate impairment, each starting with the field it is about; none when it can be applied. */
export function validateNetworkImpairment(candidate: NetworkImpairmentCandidate): readonly string[] {
    return [
        ...validateDelay(candidate.latencyMs, 'latencyMs'),
        ...validateDelay(candidate.jitterMs, 'jitterMs'),
        ...(isNumberWithin(candidate.lossRatio, 0, 1) ? [] : ['lossRatio must be a number from 0 to below 1']),
        ...validateLimit(candidate.bytesPerSecond, 'bytesPerSecond', 'uncapped'),
        ...validateLimit(candidate.queueLimitMs, 'queueLimitMs', 'unbounded'),
        ...(Number.isInteger(candidate.seed) && isNumberWithin(candidate.seed, 0, SEED_COUNT)
            ? []
            : [`seed must be an integer from 0 to ${SEED_COUNT - 1}`]),
        ...Object.keys(candidate)
            .filter((field) => !NETWORK_IMPAIRMENT_FIELDS.includes(field))
            .map((field) => `${field} is unknown`)
    ];
}

/** Reads an impairment from outside the program; left names every issue of one that cannot be applied. */
export function decodeNetworkImpairment(candidate: unknown): Either<readonly string[], NetworkImpairment> {
    if (!isApiJsonObject(candidate)) {
        return Either.ofLeft(['impairment must be an object']);
    }
    const fields: NetworkImpairmentCandidate = candidate;
    const issues = validateNetworkImpairment(fields);
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight({ ...(fields as NetworkImpairment) });
}

function isNumberWithin(value: ApiJsonValue | undefined, minimum: number, belowMaximum: number): value is number {
    return typeof value === 'number' && value >= minimum && value < belowMaximum;
}

function validateDelay(value: ApiJsonValue | undefined, field: string): readonly string[] {
    return isNumberWithin(value, 0, Infinity) ? [] : [`${field} must be a number of milliseconds, 0 or more`];
}

function validateLimit(value: ApiJsonValue | undefined, field: string, withoutLimit: string): readonly string[] {
    return value === withoutLimit || (isNumberWithin(value, 0, Infinity) && value !== 0)
        ? []
        : [`${field} must be a number above 0 or '${withoutLimit}'`];
}
