import { appendFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

import { computeSharedStart, type WorkflowJobState } from './compute-shared-start.ts';

/**
 * Waits until every machine of this workflow run has a runner, and gives the step's output `start_at`. GitHub's queue can
 * hold a machine back for longer than any start chosen beforehand.
 */
const machineCount = Number(process.argv[2]);
const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_TOKEN, GITHUB_OUTPUT } =
    process.env;
const longestWaitMs = 60 * 60_000;
const askUntilEpochMs = Date.now() + Number(process.env.WAIT_SECONDS) * 1000;
const pollMs = Number(process.env.WAIT_POLL_SECONDS) * 1000;

let shared = computeSharedStart(await readJobs(), machineCount, longestWaitMs);
while (shared.kind === 'wait' && Date.now() < askUntilEpochMs) {
    await sleep(pollMs);
    shared = computeSharedStart(await readJobs(), machineCount, longestWaitMs);
}
if (shared.kind === 'start') {
    appendFileSync(GITHUB_OUTPUT ?? '', `start_at=${new Date(shared.startAtEpochMs).toISOString()}\n`);
}
else {
    console.log(
        '::error::Not every machine got a runner within an hour, so nobody plays. Start again when GitHub is less busy.'
    );
    process.exitCode = 1;
}

/** No jobs when GitHub gives no answer, so that the next question decides. */
async function readJobs(): Promise<readonly WorkflowJobState[]> {
    const url =
        `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/attempts/${GITHUB_RUN_ATTEMPT}/jobs?per_page=100`;
    try {
        const response = await fetch(url, {
            headers: { authorization: `Bearer ${GITHUB_TOKEN}` },
            signal: AbortSignal.timeout(20_000)
        });
        if (!response.ok) {
            console.log(`GitHub answered ${response.status}.`);
            return [];
        }
        const { jobs }: { readonly jobs: readonly WorkflowJobState[]; } = await response.json();
        return jobs;
    }
    catch (error) {
        console.log(`GitHub gave no answer: ${error instanceof Error ? error.name : 'unknown'}.`);
        return [];
    }
}
