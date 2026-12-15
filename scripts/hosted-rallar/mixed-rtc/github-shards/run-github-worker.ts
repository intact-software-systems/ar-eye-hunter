import { isJsonObject } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/decode-mixed-rtc-evidence.ts';
import { RALLAR_BLACK_BOX_DISTRIBUTED_RUN_STATES } from '../../../../packages/shared-test/rallar-bb-test/distributed-run.ts';
import { isDistributedRunTerminalState } from '../../../../packages/shared-test/rallar-bb-test/distributed/distributed-run-rollup.ts';
import { TryWithPolicy } from '../../../../packages/shared/resilience/try-with-policy.ts';

import type { MixedRtcAgent } from '../join-mixed-rtc-agent.ts';
import { readControlResource, readFleetResults } from '../read-hosted-evidence.ts';
import {
    MIXED_RTC_PILOT_TIMEOUT_MS,
    type HostedJob,
    type HostedRecipeOutcome
} from '../run-hosted-recipe.ts';

import { readIceSamples, writeFleetIce } from './read-ice-samples.ts';

class WaitingForTerminal extends Error {}

/** Only the primary submits the recipe. Workers keep their pages open through the same distributed run. */
export async function runGithubWorker(
    config: HostedJob,
    agents: readonly MixedRtcAgent[]
): Promise<HostedRecipeOutcome> {
    const policy = TryWithPolicy.defaults().maxAttempts(500).maxElapsedMsecs(MIXED_RTC_PILOT_TIMEOUT_MS)
        .maxRetryIntervalMsecs(2_000).retryIf((error) => error instanceof WaitingForTerminal && !config.signal.aborted);
    let controllerSucceeded: boolean | undefined;
    try {
        controllerSucceeded = await policy.run(() => readTerminal(config));
    }
    catch {
        return { stage: 'controller', controllerSucceeded, collectionFailure: undefined };
    }
    if (controllerSucceeded === undefined) {
        return { stage: 'controller', controllerSucceeded, collectionFailure: undefined };
    }
    // A failed rollup may precede the other pages' final results. Keep only this shard alive for its own assignments.
    const failure = controllerSucceeded
        ? undefined
        : (await readFleetResults(config, agents.map((agent) => agent.agentId))).failure;
    const samples = await readIceSamples(config, agents);
    if (!samples) {
        return { stage: 'evidence', controllerSucceeded, collectionFailure: failure };
    }
    const recorded = await writeFleetIce(config, samples);
    if (failure || recorded.left) {
        return { stage: 'evidence', controllerSucceeded, collectionFailure: failure ?? recorded.left };
    }
    const stage = !controllerSucceeded
        ? 'controller'
        : recorded.right?.coverage.measured === agents.length
        ? 'complete'
        : 'ice';
    return { stage, controllerSucceeded, collectionFailure: undefined };
}

async function readTerminal(config: HostedJob): Promise<boolean | undefined> {
    config.signal.throwIfAborted();
    const distributedRunId = 'dist-' + config.runId;
    const response = await readControlResource(config, '/distributed-runs/' + distributedRunId, 15000);
    if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 404) {
            throw new WaitingForTerminal();
        }
        return undefined;
    }
    const snapshot = await response.json();
    if (
        !isJsonObject(snapshot) || snapshot.controlRunId !== config.runId ||
        snapshot.distributedRunId !== distributedRunId
    ) {
        return undefined;
    }
    const state = RALLAR_BLACK_BOX_DISTRIBUTED_RUN_STATES.find((value) => value === snapshot.state);
    if (!state) {
        return undefined;
    }
    if (!isDistributedRunTerminalState(state)) {
        throw new WaitingForTerminal();
    }
    return state === 'passed';
}
