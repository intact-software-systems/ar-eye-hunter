import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

import { validateMixedRtcRunId } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/mixed-rtc-pair.ts';

import { joinMixedRtcAgent } from './join-mixed-rtc-agent.ts';
import { launchCloudflare, type PilotSession } from './launch-cloudflare.ts';
import { runHostedRecipe } from './run-hosted-recipe.ts';
import { startMixedRtcPair } from './start-mixed-rtc-pair.ts';

const {
    CLOUDFLARE_ACCOUNT_ID: accountId,
    CLOUDFLARE_API_TOKEN: apiToken,
    RALLAR_CONTROL_READ_TOKEN: readToken,
    HETZNER_HOST: host,
    HETZNER_USER: user,
    HOME,
    PATH
} = process.env;
const [runId, directory] = process.argv.slice(2);
if (
    !directory || validateMixedRtcRunId(runId).length || !accountId || !/^[a-f0-9]{32}$/i.test(accountId) ||
    !apiToken || !readToken || !host || !user
) {
    console.error('Missing mixed RTC settings or invalid run ID');
    process.exit(2);
}

const cancellation = new AbortController();
process.once('SIGTERM', () => cancellation.abort());
process.once('SIGINT', () => cancellation.abort());
const signal = AbortSignal.any([cancellation.signal, AbortSignal.timeout(480000)]);
const config = { runId, directory, host, user, readToken, signal };
const outcome = await startMixedRtcPair({
    launchGithub: async (): Promise<PilotSession> => {
        const browser = await chromium.launch({ env: { HOME, PATH }, handleSIGINT: false, handleSIGTERM: false });
        return { connect: async () => browser, close: () => browser.close() };
    },
    launchCloudflare: () => launchCloudflare({ accountId, apiToken, signal, request: fetch }),
    join: async (github, cloudflare) => {
        const local = await joinMixedRtcAgent(await github.connect(), 'github', { runId, signal });
        const remote = await joinMixedRtcAgent(await cloudflare.connect(), 'cloudflare', { runId, signal });
        return [local, remote];
    },
    run: (agents) => runHostedRecipe(config, agents)
}, signal);
console.log(JSON.stringify(outcome));
await writeFile(join(directory, 'outcome.json'), JSON.stringify(outcome), { flag: 'wx' });
process.exitCode = outcome.stage === 'complete' && outcome.cleanup ? 0 : 1;
