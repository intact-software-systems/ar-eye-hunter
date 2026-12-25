import {
    ALM_CONFORMANCE_CARRIERS,
    type AlmConformanceCarrier
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import {
    ALM_SEVERE_CONDITION_NAMES,
    createAlmSevereConditions,
    type AlmSevereConditionName,
    type AlmSevereEntryLimit
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { resolveAlmSevereConditionUnderEntryLimit } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/resolve-alm-severe-condition-under-entry-limit.ts';
import { ALM_SEVERE_MAX_SEED } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/decode-alm-severe-run-parameters.ts';
import type { AlmSevereAskedRuns } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/summary/compute-alm-severe-summary.ts';
import { Either } from '@shared/resilience/Either.ts';

/** The workflow's inputs as typed: each a comma-separated list, but `repeats`, which is one number. */
export interface AlmSevereObservationInputs {
    readonly conditions: string;
    readonly carriers: string;
    readonly seeds: string;
    /** For each seed. */
    readonly repeats: string;
}

/** One job of the workflow's matrix: one run of each condition, one after another. */
export interface AlmSevereObservationJob {
    readonly carrier: AlmConformanceCarrier;
    readonly seed: number;
    readonly repeat: number;
    /** In the order the job runs them. */
    readonly conditions: readonly AlmSevereConditionName[];
}

export interface AlmSevereObservationPlan {
    /** Empty when the build refuses every condition asked for. */
    readonly jobs: readonly AlmSevereObservationJob[];
    /** Every cell asked for, one the build refuses included, so that the summary counts its runs as missing. */
    readonly asked: readonly AlmSevereAskedRuns[];
    /** Why no job runs a condition that was asked for. */
    readonly refusals: readonly string[];
}

interface ObservationRequest {
    readonly conditions: readonly AlmSevereConditionName[];
    readonly carriers: readonly AlmConformanceCarrier[];
    readonly seeds: readonly number[];
    readonly repeats: number;
}

/** GitHub starts no more jobs than this from one matrix. */
const MAX_JOBS = 256;

/**
 * A job holds one carrier, seed and repeat, so the runs of one cell are spread over as many runners as it has runs, and
 * its spread holds the difference between runners. Each next seed or repeat starts one condition later in the list, so
 * no condition is always the first or the last on its runner. The left names every input that is not accepted.
 */
export function computeAlmSevereObservationPlan(
    inputs: AlmSevereObservationInputs,
    entryLimit: AlmSevereEntryLimit
): Either<readonly string[], AlmSevereObservationPlan> {
    return decodeInputs(inputs).mapRight((request) => createPlan(request, entryLimit));
}

function decodeInputs(inputs: AlmSevereObservationInputs): Either<readonly string[], ObservationRequest> {
    const conditions = decodeNames('conditions', inputs.conditions, ALM_SEVERE_CONDITION_NAMES);
    const carriers = decodeNames('carriers', inputs.carriers, ALM_CONFORMANCE_CARRIERS);
    const seeds = decodeSeeds(inputs.seeds);
    const repeats = decodeRepeats(inputs.repeats);
    if (
        conditions.right === undefined || carriers.right === undefined || seeds.right === undefined ||
        repeats.right === undefined
    ) {
        return Either.ofLeft([conditions, carriers, seeds, repeats].flatMap(({ left }) => left ?? []));
    }
    const jobCount = carriers.right.length * seeds.right.length * repeats.right;
    return jobCount > MAX_JOBS
        ? Either.ofLeft([
            `carriers, seeds and repeats make ${jobCount} jobs, and one start of the workflow can hold ${MAX_JOBS}`
        ])
        : Either.ofRight({
            conditions: conditions.right,
            carriers: carriers.right,
            seeds: seeds.right,
            repeats: repeats.right
        });
}

function createPlan(request: ObservationRequest, entryLimit: AlmSevereEntryLimit): AlmSevereObservationPlan {
    const { conditions, carriers, seeds, repeats } = request;
    const refusals = createAlmSevereConditions(entryLimit)
        .filter(({ name }) => conditions.includes(name))
        .flatMap((condition) => resolveAlmSevereConditionUnderEntryLimit(condition, entryLimit).left ?? []);
    const runnable = conditions.filter((name) => refusals.every(({ conditionName }) => conditionName !== name));
    return {
        jobs: runnable.length === 0
            ? []
            : carriers.flatMap((carrier) => createJobsOfCarrier(carrier, { ...request, conditions: runnable })),
        asked: conditions.flatMap((condition) =>
            carriers.map((carrier) => ({ condition, carrier, runs: seeds.length * repeats }))
        ),
        refusals: refusals.map(({ reason }) => reason)
    };
}

function createJobsOfCarrier(
    carrier: AlmConformanceCarrier,
    { conditions, seeds, repeats }: ObservationRequest
): readonly AlmSevereObservationJob[] {
    return seeds.flatMap((seed, seedIndex) =>
        Array.from({ length: repeats }, (_, repeatIndex) => {
            const first = (seedIndex + repeatIndex) % conditions.length;
            return {
                carrier,
                seed,
                repeat: repeatIndex + 1,
                conditions: [...conditions.slice(first), ...conditions.slice(0, first)]
            };
        })
    );
}

function decodeNames<T extends string>(
    input: string,
    text: string,
    accepted: readonly T[]
): Either<readonly string[], readonly T[]> {
    const words = toWords(text);
    const names = words.flatMap((word) => accepted.filter((name) => name === word));
    return names.length === words.length && !hasDuplicate(names)
        ? Either.ofRight(names)
        : Either.ofLeft([
            `${input}=${text} is not accepted: it is a comma-separated list, each once, of ${accepted.join(', ')}`
        ]);
}

function decodeSeeds(text: string): Either<readonly string[], readonly number[]> {
    const words = toWords(text);
    const seeds = words.map(Number);
    return words.every((word) => /^\d+$/.test(word)) && seeds.every((seed) => seed <= ALM_SEVERE_MAX_SEED) &&
            !hasDuplicate(seeds)
        ? Either.ofRight(seeds)
        : Either.ofLeft([
            `seeds=${text} is not accepted: it is a comma-separated list, each once, of integers from 0 to ` +
            `${ALM_SEVERE_MAX_SEED}`
        ]);
}

function decodeRepeats(text: string): Either<readonly string[], number> {
    const repeats = /^\d+$/.test(text.trim()) ? Number(text) : 0;
    return repeats >= 1 && repeats <= MAX_JOBS
        ? Either.ofRight(repeats)
        : Either.ofLeft([`repeats=${text} is not accepted: it is an integer from 1 to ${MAX_JOBS}`]);
}

function toWords(text: string): readonly string[] {
    return text.split(',').map((word) => word.trim());
}

function hasDuplicate(values: readonly (string | number)[]): boolean {
    return new Set(values).size < values.length;
}
