import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { computeMixedFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { validateMixedRtcRunId } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';
import { computeGithubPlacement } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/compute-github-shard-report.ts';

import { launchGithubBrowser } from './github-shards/launch-github-browser.ts';
import { runGithubWorker } from './github-shards/run-github-worker.ts';
import { joinMixedRtcAgent } from './join-mixed-rtc-agent.ts';
import { launchCloudflare, type PilotSession } from './launch-cloudflare.ts';
import { readNetworkPlacement } from './read-network-placement.ts';
import { MIXED_RTC_PILOT_TIMEOUT_MS, runHostedRecipe } from './run-hosted-recipe.ts';
import { startMixedRtcFleet } from './start-mixed-rtc-fleet.ts';

const {
    CLOUDFLARE_ACCOUNT_ID: accountId,
    CLOUDFLARE_API_TOKEN: apiToken,
    RALLAR_CONTROL_READ_TOKEN: readToken,
    RALLAR_BLACK_BOX_INVITATION_CODE: invitationCode,
    HETZNER_HOST: host,
    HETZNER_USER: user,
    PILOT_MODE: mode
} = process.env;
const [runId, directory, github, cloudflare, shardIndex] = process.argv.slice(2);
const fleet = computeMixedFleet(github, cloudflare);
const placement = fleet && computeGithubPlacement(fleet.roster).find((job) => String(job.shardIndex) === shardIndex);
const controller = placement?.shardIndex === 1 && host && user ? { host, user } : undefined;
if (
    !fleet || !placement || (fleet.total > 10 && mode !== 'mixed-rtc-cli') || !directory ||
    validateMixedRtcRunId(runId).length ||
    !readToken || (placement.shardIndex === 1 && !controller) ||
    (mode !== 'mixed-rtc-cli' &&
        (mode !== 'mixed-rtc' || !accountId || !/^[a-f0-9]{32}$/i.test(accountId) || !apiToken))
) {
    console.error('Missing mixed RTC settings or invalid run ID');
    process.exit(2);
}

const cancellation = new AbortController();
process.once('SIGTERM', () => cancellation.abort());
process.once('SIGINT', () => cancellation.abort());
const signal = AbortSignal.any([cancellation.signal, AbortSignal.timeout(MIXED_RTC_PILOT_TIMEOUT_MS)]);
const config = { roster: fleet.roster, runId, directory, readToken, signal };
const assignment = { github: placement.agentIds, cloudflare: fleet.roster.cloudflare };
const outcome = await startMixedRtcFleet(assignment, {
    launchGithub: async (): Promise<PilotSession> => {
        const browser = await launchGithubBrowser('fleet');
        return { connect: async () => browser, close: () => browser.close() };
    },
    launchCloudflare: mode === 'mixed-rtc' && apiToken && accountId
        ? () => launchCloudflare({ accountId, apiToken, signal, request: fetch })
        : undefined,
    join: async (session, provider, agentId) =>
        joinMixedRtcAgent(await session.connect(), provider, {
            runId,
            agentId,
            signal,
            operatorToken: readToken,
            invitationCode: invitationCode || undefined
        }),
    run: (agents) =>
        controller ? runHostedRecipe({ ...config, ...controller }, agents) : runGithubWorker(config, agents)
}, signal);
const report = {
    ...outcome,
    githubPlacement: [{ ...placement, ...await readNetworkPlacement() }],
    runId,
    github: fleet.roster.github.length,
    cloudflare: fleet.roster.cloudflare.length,
    cloudflareOwner: mode === 'mixed-rtc-cli' ? 'cli' : 'runner'
};
console.log(JSON.stringify(report));
await writeFile(join(directory, 'outcome.json'), JSON.stringify(report), { flag: 'wx' });
process.exitCode = outcome.stage === 'complete' && outcome.cleanup ? 0 : 1;
