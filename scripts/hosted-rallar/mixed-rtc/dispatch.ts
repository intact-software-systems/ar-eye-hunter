import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

import type { MixedFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import {
    computeTrialComparison,
    type TrialEvidence,
    type TrialStop
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/compute-trial-comparison.ts';

import { isCloudflareIdle } from './cloudflare-sessions.ts';
import { readBranchCommit, startWorkflow } from './github-workflow.ts';
import { HostedTrial } from './hosted-trial.ts';
import {
    decodeDispatchPlan,
    matchesDeployment,
    type DispatchPlan
} from './qualification-plan.ts';

interface DispatchSettings extends DispatchPlan {
    readonly evidenceDirectory: string | undefined;
    readonly runs: Set<string>;
    /** The control server's operator token, which issues each agent its own. */
    readonly operatorToken: string;
}

async function dispatch(
    plan: DispatchSettings,
    fleet: MixedFleet,
    signal: AbortSignal
): Promise<Omit<TrialEvidence, 'planned' | 'elapsedMs' | 'passed'>> {
    const { ref, qualification } = plan;
    let stopReason: TrialStop = 'pin';
    try {
        if (qualification) {
            if (await readBranchCommit(ref, signal) !== qualification.commit) {
                return { stopReason };
            }
            stopReason = 'deployment';
            if (!await matchesDeployment(qualification, signal)) {
                return { stopReason };
            }
            stopReason = 'capacity';
            if (!await isCloudflareIdle(signal)) {
                return { stopReason };
            }
        }
        stopReason = 'workflow';
        const id = await startWorkflow(plan, fleet, signal);
        if (!id || plan.runs.has(id)) {
            return { stopReason };
        }
        plan.runs.add(id);
        const trial = new HostedTrial(id, fleet, plan.operatorToken, signal);
        return await trial.run(qualification?.commit, plan.evidenceDirectory);
    }
    catch {
        return { stopReason };
    }
}

async function initEvidenceDirectory(directory: string): Promise<boolean> {
    if (!isAbsolute(directory)) {
        return false;
    }
    try {
        await mkdir(directory, { mode: 0o700 });
        return true;
    }
    catch {
        return false;
    }
}

const plan = decodeDispatchPlan(process.argv.slice(2));
const evidenceDirectory = process.env.RALLAR_MIXED_RTC_EVIDENCE_DIR;
const operatorToken = process.env.RALLAR_CONTROL_READ_TOKEN;
if (!operatorToken) {
    console.error(JSON.stringify({ passed: false, stopReason: 'missing-RALLAR_CONTROL_READ_TOKEN' }));
    process.exit(2);
}
if (
    !plan || (plan.qualification?.repeat15 === 3 && !evidenceDirectory) ||
    !process.env.CLOUDFLARE_ACCOUNT_ID ||
    evidenceDirectory !== undefined && (!plan.qualification || !await initEvidenceDirectory(evidenceDirectory))
) {
    console.error(JSON.stringify({ passed: false, stopReason: 'invalid-settings-or-budget' }));
    process.exit(2);
}
const cancellation = new AbortController();
process.once('SIGINT', () => cancellation.abort());
process.once('SIGTERM', () => cancellation.abort());

const attempts: TrialEvidence[] = [];
let cloudflareMinutes = 0;
const settings: DispatchSettings = { ...plan, evidenceDirectory, operatorToken, runs: new Set() };
for (const fleet of plan.fleets) {
    cloudflareMinutes += fleet.budget.cloudflareMinutes;
    const signal = AbortSignal.any([cancellation.signal, AbortSignal.timeout(840000)]);
    const budget = { cohort: fleet.budget, cloudflareMinutes };
    console.log(JSON.stringify({ planned: fleet.total, qualification: plan.qualification, budget }));
    const started = performance.now();
    const result = await dispatch(settings, fleet, signal);
    const elapsedMs = Math.round(performance.now() - started);
    const timing = result.timing;
    const missingTiming = plan.qualification?.repeat15 === 3 && fleet.total >= 30 &&
        (!timing ||
            [timing.connectionMs, timing.layoutMs, timing.deliveryMs].some((phase) => phase.measured !== fleet.total));
    const stopReason = signal.aborted
        ? signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled'
        : result.stopReason ?? (missingTiming ? 'evidence' : undefined);
    const attempt: TrialEvidence = { ...result, planned: fleet.total, elapsedMs, stopReason, passed: !stopReason };
    attempts.push(attempt);
    console.log(JSON.stringify({ ...attempt, budget, qualification: plan.qualification }));
    if (plan.qualification?.repeat15 === 3 && evidenceDirectory) {
        try {
            const file = stopReason || attempts.length === plan.fleets.length
                ? 'comparison.json'
                : 'through-' + attempts.length + '.json';
            const report = {
                qualification: plan.qualification,
                reservedMinutes: cloudflareMinutes,
                ...computeTrialComparison(attempts, plan.fleets.map((cohort) => cohort.total))
            };
            await writeFile(join(evidenceDirectory, file), JSON.stringify(report) + '\n', { flag: 'wx', mode: 0o600 });
        }
        catch {
            console.error(JSON.stringify({ passed: false, stopReason: 'evidence' }));
            process.exitCode = 1;
            break;
        }
    }
    if (stopReason) {
        process.exitCode = 1;
        break;
    }
}
