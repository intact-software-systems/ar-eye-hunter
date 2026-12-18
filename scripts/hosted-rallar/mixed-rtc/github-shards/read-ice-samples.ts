import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { JsonComparisonObject } from '../../../../packages/shared-test/json-compare/compare-json-values.ts';
import {
    computeFleetIceReport,
    type FleetIceReport
} from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-ice-report.ts';
import { decodeObservation } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';
import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { readSelectedPairs, type MixedRtcAgent } from '../join-mixed-rtc-agent.ts';
import type { CollectionFailure } from '../read-hosted-evidence.ts';
import type { HostedJob } from '../run-hosted-recipe.ts';

export async function readIceSamples(
    config: HostedJob,
    agents: readonly MixedRtcAgent[]
): Promise<JsonComparisonObject[] | undefined> {
    const { signal, runId } = config;
    if (signal.aborted) {
        return undefined;
    }
    // Browser cleanup can release a pending page evaluation only after the run returns.
    const stopped = Promise.withResolvers<undefined>();
    const onAbort = () => stopped.resolve(undefined);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
        const pending = Promise.allSettled(agents.map((agent) => readSelectedPairs(agent, runId)));
        const readings = await Promise.race([pending, stopped.promise]);
        return readings?.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
    }
    finally {
        signal.removeEventListener('abort', onAbort);
    }
}

export async function writeFleetIce(
    { runId, roster, directory }: HostedJob,
    samples: readonly JsonComparisonObject[]
): Promise<Either<CollectionFailure, FleetIceReport>> {
    let step: CollectionFailure['step'] = 'report-analysis';
    try {
        const ice = computeFleetIceReport(
            runId,
            roster,
            samples.flatMap((sample) => decodeObservation(runId, sample, roster))
        );
        step = 'ice-write';
        await writeFile(join(directory, 'ice.json'), JSON.stringify(ice), { flag: 'wx' });
        return Either.ofRight(ice);
    }
    catch {
        return Either.ofLeft({ step, httpStatus: undefined });
    }
}
