import { mkdir } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

import type { MixedFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import type { MixedQualification } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-qualification.ts';
import {
    summarizeCloudflareReads,
    type CloudflareCollection
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/decode-cloudflare-collection.ts';

import { CloudflareSessions, isCloudflareIdle } from './cloudflare-sessions.ts';
import {
    cancelWorkflow,
    collectQualification,
    readBranchCommit,
    startWorkflow,
    waitForRunner,
    watchWorkflow
} from './github-workflow.ts';
import {
    decodeDispatchPlan,
    matchesDeployment,
    type DispatchPlan
} from './qualification-plan.ts';
import type { WorkflowFailure } from './resolve-workflow-state.ts';

type StopReason =
    | MixedQualification['stopReason']
    | 'pin'
    | 'deployment'
    | 'capacity'
    | 'workflow'
    | 'acquisition'
    | 'cancelled'
    | 'timeout';

interface DispatchSettings extends DispatchPlan {
    readonly evidenceDirectory: string | undefined;
    readonly runs: Set<string>;
}

async function dispatch(plan: DispatchSettings, fleet: MixedFleet, signal: AbortSignal) {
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
        if (!id || plan.runs.has(id)) {
            return { stopReason };
        }
        plan.runs.add(id);
        const trial = new HostedTrial(id, fleet, signal);
        return await trial.run(qualification?.commit, plan.evidenceDirectory);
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
    private workflowFailure: WorkflowFailure | undefined;
    private cloudflare: CloudflareCollection | undefined;
    private stopReason: StopReason = 'workflow';

    constructor(id: string, fleet: MixedFleet, signal: AbortSignal) {
        this.id = id;
        this.fleet = fleet;
        this.signal = signal;
        this.sessions = new CloudflareSessions('mixed-' + id + '-1', fleet.roster);
    }

    async run(commit: string | undefined, evidenceDirectory: string | undefined) {
        try {
            await this.start(commit);
        }
        catch {
            // Commands and browser errors can contain private settings. Keep the current phase only.
        }
        const deleted = await this.sessions.close();
        const acquired = this.sessions.acquired;
        const cancelRequested = this.workflow || this.workflowFailure?.canCancel === false
            ? undefined
            : await cancelWorkflow(this.id);
        const idle = commit ? await isCloudflareIdle(AbortSignal.timeout(15000)) : undefined;
        const cleanup = deleted === acquired && idle !== false;
        let evidence: MixedQualification | undefined;
        const collection = this.cloudflare && summarizeCloudflareReads(this.cloudflare.cloudflareReads);
        if (commit && this.workflow !== undefined && this.cloudflare) {
            const { id, fleet, signal } = this;
            evidence = await collectQualification({
                id,
                fleet,
                cloudflare: this.cloudflare,
                signal,
                evidenceDirectory
            }).catch(() => undefined);
            if (this.workflow && collection?.cloudflareCollectionComplete && evidence) {
                this.stopReason = evidence.stopReason;
            }
        }
        return {
            ...evidence,
            runId: this.id,
            workflow: this.workflow,
            workflowFailure: this.workflowFailure,
            evidenceStopReason: this.workflow === false ? evidence?.stopReason : undefined,
            ...collection,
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
        this.workflowFailure = await waitForRunner(id, commit, signal);
        if (this.workflowFailure) {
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
        this.workflowFailure = await watchWorkflow(id, commit, signal);
        this.workflow = !this.workflowFailure;
        if (!commit) {
            this.stopReason = this.workflow ? undefined : 'workflow';
            return;
        }
        this.stopReason = this.workflow ? 'evidence' : 'workflow';
        this.cloudflare = await this.sessions.readObservations(signal);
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
if (
    !plan || !process.env.CLOUDFLARE_ACCOUNT_ID ||
    evidenceDirectory !== undefined && (!plan.qualification || !await initEvidenceDirectory(evidenceDirectory))
) {
    console.error(JSON.stringify({ passed: false, stopReason: 'invalid-settings-or-budget' }));
    process.exit(2);
}
const cancellation = new AbortController();
process.once('SIGINT', () => cancellation.abort());
process.once('SIGTERM', () => cancellation.abort());

let cloudflareMinutes = 0;
const settings: DispatchSettings = { ...plan, evidenceDirectory, runs: new Set() };
for (const fleet of plan.fleets) {
    cloudflareMinutes += fleet.budget.cloudflareMinutes;
    const signal = AbortSignal.any([cancellation.signal, AbortSignal.timeout(840000)]);
    const budget = { cohort: fleet.budget, cloudflareMinutes };
    console.log(JSON.stringify({ planned: fleet.total, qualification: plan.qualification, budget }));
    const result = await dispatch(settings, fleet, signal);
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
