import { setTimeout as wait } from 'node:timers/promises';

import type { JsonValue } from '../../../packages/shared-test/json-compare/compare-json-values.ts';
import type { MixedRoster } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { computeRecordedStarts } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';
import { Either } from '../../../packages/shared/resilience/Either.ts';
import { TryWithExhaustedError, TryWithPolicy } from '../../../packages/shared/resilience/try-with-policy.ts';

import { readFleetEvents } from './read-fleet-events.ts';
import { MissingRecordedRows, readMixedRtcRows } from './read-mixed-rtc-rows.ts';

export interface HostedControl {
    readonly runId: string;
    readonly roster: MixedRoster;
    readonly readToken: string;
    readonly signal: AbortSignal;
}

export interface CollectionFailure {
    readonly step:
        | 'ice-write'
        | 'results-fetch'
        | 'results-decode'
        | 'events-fetch'
        | 'events-stream'
        | 'report-analysis'
        | 'receipts-write';
    readonly httpStatus: number | undefined;
}

interface ResultsSnapshot {
    readonly rows: readonly JsonValue[];
    readonly failure: CollectionFailure | undefined;
}

const evidenceBudgetMs = 90000;

class WaitingForStarts extends Error {}

interface HostedEvidence extends ResultsSnapshot {
    readonly events: readonly JsonValue[];
}

export async function readHostedEvidence(config: HostedControl, controllerSucceeded: boolean): Promise<HostedEvidence> {
    const { github, cloudflare } = config.roster;
    const results = await readFleetResults(config, controllerSucceeded ? [] : [...github, ...cloudflare]);
    const events = await readEvidence(config, 'events');
    return { rows: results.rows, events: events.right ?? [], failure: results.failure ?? events.left };
}

export async function readFleetResults(
    config: HostedControl,
    pendingAgents: readonly string[]
): Promise<ResultsSnapshot> {
    const { signal, runId } = config;
    const deadline = performance.now() + evidenceBudgetMs;
    // Six backoffs span the 10s, 4s and 2s post-send waits even at minimum jitter.
    const policy = TryWithPolicy.defaults().maxAttempts(7).maxElapsedMsecs(evidenceBudgetMs)
        .retryIf((error) => error instanceof WaitingForStarts && !signal.aborted)
        .waitBeforeRetry(({ delayMsecs }) => wait(delayMsecs, undefined, { signal }));
    let rows: readonly JsonValue[] = [];
    let recorded: string[] = [];
    try {
        return await policy.run(async () => {
            const remaining = Math.floor(deadline - performance.now());
            if (signal.aborted || remaining <= 0) {
                return { rows, failure: undefined };
            }
            const result = await readEvidence(config, 'results', remaining);
            if (!result.right) {
                return { rows, failure: result.left };
            }
            const observed = computeRecordedStarts(runId, pendingAgents, result.right);
            // Snapshots are cumulative. Equal counts can hide a duplicate or lost assignment.
            if (recorded.some((id) => !observed.includes(id))) {
                return { rows, failure: { step: 'results-decode', httpStatus: undefined } };
            }
            rows = result.right;
            recorded = observed;
            if (recorded.length < pendingAgents.length) {
                throw new WaitingForStarts();
            }
            return { rows, failure: undefined };
        });
    }
    catch (error) {
        if (signal.aborted || error instanceof TryWithExhaustedError && error.cause instanceof WaitingForStarts) {
            return { rows, failure: undefined };
        }
        throw error;
    }
}

export async function readEvidence(
    config: HostedControl,
    source: 'results' | 'events',
    timeoutMs = evidenceBudgetMs
): Promise<Either<CollectionFailure, JsonValue[]>> {
    let response: Response;
    const failure = {
        results: { fetch: 'results-fetch', decode: 'results-decode' },
        events: { fetch: 'events-fetch', decode: 'events-stream' }
    } as const;
    try {
        config.signal.throwIfAborted();
        response = await readControl(config, '/' + source + '.jsonl', timeoutMs);
    }
    catch {
        return Either.ofLeft({ step: failure[source].fetch, httpStatus: undefined });
    }
    const { status } = response;
    const httpStatus = Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined;
    try {
        const rows = source === 'events'
            ? await readFleetEvents(response, config.runId)
            : await readMixedRtcRows(response, 'results');
        return Either.ofRight(rows);
    }
    catch (error) {
        const step = error instanceof MissingRecordedRows ? failure[source].fetch : failure[source].decode;
        return Either.ofLeft({ step, httpStatus });
    }
}

export function readControl(config: HostedControl, suffix: string, timeoutMs: number): Promise<Response> {
    return readControlResource(config, '/runs/' + config.runId + suffix, timeoutMs);
}

export function readControlResource(config: HostedControl, path: string, timeoutMs: number): Promise<Response> {
    return fetch('https://control.rallar.intactss.com' + path, {
        headers: { authorization: 'Bearer ' + config.readToken },
        redirect: 'error',
        signal: AbortSignal.any([config.signal, AbortSignal.timeout(timeoutMs)])
    });
}
