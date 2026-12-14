import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

import { computeMixedFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import { validateMixedRtcRunId } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';

import { joinMixedRtcAgent } from './join-mixed-rtc-agent.ts';
import { launchCloudflare, type PilotSession } from './launch-cloudflare.ts';
import { MIXED_RTC_PILOT_TIMEOUT_MS, runHostedRecipe } from './run-hosted-recipe.ts';
import { startMixedRtcFleet } from './start-mixed-rtc-fleet.ts';

const {
    CLOUDFLARE_ACCOUNT_ID: accountId,
    CLOUDFLARE_API_TOKEN: apiToken,
    RALLAR_CONTROL_READ_TOKEN: readToken,
    HETZNER_HOST: host,
    HETZNER_USER: user,
    PILOT_MODE: mode,
    HOME,
    PATH
} = process.env;
const [runId, directory, github, cloudflare] = process.argv.slice(2);
const fleet = computeMixedFleet(github, cloudflare);
if (
    !fleet || (fleet.total === 30 && mode !== 'mixed-rtc-cli') || !directory || validateMixedRtcRunId(runId).length ||
    !readToken || !host || !user ||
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
const config = { roster: fleet.roster, runId, directory, host, user, readToken, signal };
const outcome = await startMixedRtcFleet(fleet.roster, {
    launchGithub: async (): Promise<PilotSession> => {
        const browser = await chromium.launch({ env: { HOME, PATH }, handleSIGINT: false, handleSIGTERM: false });
        return { connect: async () => browser, close: () => browser.close() };
    },
    launchCloudflare: mode === 'mixed-rtc' && apiToken && accountId
        ? () => launchCloudflare({ accountId, apiToken, signal, request: fetch })
        : undefined,
    join: async (session, provider, agentId) =>
        joinMixedRtcAgent(await session.connect(), provider, { runId, agentId, signal }),
    run: (agents) => runHostedRecipe(config, agents)
}, signal);
const report = {
    ...outcome,
    runId,
    github: fleet.roster.github.length,
    cloudflare: fleet.roster.cloudflare.length,
    cloudflareOwner: mode === 'mixed-rtc-cli' ? 'cli' : 'runner'
};
console.log(JSON.stringify(report));
await writeFile(join(directory, 'outcome.json'), JSON.stringify(report), { flag: 'wx' });
process.exitCode = outcome.stage === 'complete' && outcome.cleanup ? 0 : 1;
