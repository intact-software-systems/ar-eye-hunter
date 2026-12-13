import type { MixedFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import type { MixedQualification } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-qualification.ts';
import type { MixedRtcObservation } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';

import { CloudflareSessions, isCloudflareIdle } from './cloudflare-sessions.ts';
import {
    cancelWorkflow,
    readBranchCommit,
    readQualification,
    startWorkflow,
    waitForRunner,
    watchWorkflow
} from './github-workflow.ts';
import { decodeDispatchPlan, matchesDeployment, type DispatchPlan } from './qualification-plan.ts';

type StopReason =
    | MixedQualification['stopReason']
    | 'pin'
    | 'deployment'
    | 'capacity'
    | 'workflow'
    | 'acquisition'
    | 'cancelled'
    | 'timeout';

async function dispatch(plan: DispatchPlan, fleet: MixedFleet, signal: AbortSignal) {
    const { ref, qualification } = plan;
    let stopReason: StopReason = 'pin';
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
        if (!id || runs.has(id)) {
            return { stopReason };
        }
        runs.add(id);
        const trial = new HostedTrial(id, fleet, signal);
        return await trial.run(qualification?.commit);
    }
    catch {
        return { stopReason };
    }
}

class HostedTrial {
    private readonly id: string;
    private readonly fleet: MixedFleet;
    private readonly signal: AbortSignal;
    private readonly sessions: CloudflareSessions;
    private workflow: boolean | undefined;
    private cloudflare: readonly MixedRtcObservation[] | undefined;
    private stopReason: StopReason = 'workflow';

    constructor(id: string, fleet: MixedFleet, signal: AbortSignal) {
        this.id = id;
        this.fleet = fleet;
        this.signal = signal;
        this.sessions = new CloudflareSessions('mixed-' + id + '-1', fleet.roster);
    }

    async run(commit: string | undefined) {
        try {
            await this.start(commit);
        }
        catch {
            // Commands and browser errors can contain private settings. Keep the current phase only.
        }
        const deleted = await this.sessions.close();
        const acquired = this.sessions.acquired;
        const cancelRequested = this.workflow ? undefined : await cancelWorkflow(this.id);
        const idle = commit ? await isCloudflareIdle(AbortSignal.timeout(15000)) : undefined;
        const cleanup = deleted === acquired && idle !== false;
        let evidence: MixedQualification | undefined;
        if (commit && this.workflow !== undefined && !this.signal.aborted) {
            evidence = await readQualification({
                id: this.id,
                fleet: this.fleet,
                cloudflare: this.cloudflare ?? [],
                signal: this.signal
            })
                .catch(() => undefined);
            if (this.workflow && this.cloudflare && evidence) {
                this.stopReason = evidence.stopReason;
            }
        }
        return {
            ...evidence,
            runId: this.id,
            workflow: this.workflow,
            acquired,
            deleted,
            cleanup,
            idle,
            cancelRequested,
            stopReason: !cleanup && !this.stopReason ? 'cleanup' : this.stopReason
        };
    }

    private async start(commit: string | undefined): Promise<void> {
        const { id, fleet, signal } = this;
        if (!await waitForRunner(id, commit, signal)) {
            return;
        }
        if (commit) {
            this.stopReason = 'capacity';
            if (!await isCloudflareIdle(signal)) {
                return;
            }
        }
        this.stopReason = 'acquisition';
        const startup = AbortSignal.any([signal, AbortSignal.timeout(fleet.total === 30 ? 225000 : 150000)]);
        if (!await this.sessions.start(startup)) {
            return;
        }
        this.stopReason = 'workflow';
        this.workflow = await watchWorkflow(id, commit, signal);
        if (!commit) {
            this.stopReason = this.workflow ? undefined : 'workflow';
            return;
        }
        this.stopReason = this.workflow ? 'evidence' : 'workflow';
        this.cloudflare = await this.sessions.readObservations(signal);
    }
}

const plan = decodeDispatchPlan(process.argv.slice(2));
if (!plan || !process.env.CLOUDFLARE_ACCOUNT_ID) {
    console.error(JSON.stringify({ passed: false, stopReason: 'invalid-settings-or-budget' }));
    process.exit(2);
}
const cancellation = new AbortController();
process.once('SIGINT', () => cancellation.abort());
process.once('SIGTERM', () => cancellation.abort());

let cloudflareMinutes = 0;
const runs = new Set<string>();
for (const fleet of plan.fleets) {
    cloudflareMinutes += fleet.budget.cloudflareMinutes;
    const signal = AbortSignal.any([cancellation.signal, AbortSignal.timeout(840000)]);
    const budget = { cohort: fleet.budget, cloudflareMinutes };
    console.log(JSON.stringify({ planned: fleet.total, qualification: plan.qualification, budget }));
    const result = await dispatch(plan, fleet, signal);
    const stopReason = signal.aborted
        ? signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled'
        : result.stopReason;
    console.log(
        JSON.stringify({
            ...result,
            planned: fleet.total,
            budget,
            qualification: plan.qualification,
            stopReason,
            passed: !stopReason
        })
    );
    if (stopReason) {
        process.exitCode = 1;
        break;
    }
}
