import type { MixedFleet } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-fleet.ts';
import type { MixedQualification } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-qualification.ts';
import type { TrialStop } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/compute-trial-comparison.ts';
import {
    summarizeCloudflareReads,
    type CloudflareCollection
} from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/decode-cloudflare-collection.ts';

import { CloudflareSessions, isCloudflareIdle } from './cloudflare-sessions.ts';
import {
    cancelWorkflow,
    collectQualification,
    waitForRunner,
    watchWorkflow
} from './github-workflow.ts';
import type { WorkflowFailure } from './resolve-workflow-state.ts';

export class HostedTrial {
    private readonly id: string;
    private readonly fleet: MixedFleet;
    private readonly signal: AbortSignal;
    private readonly sessions: CloudflareSessions;
    private startupMs: number | undefined;
    private workflow: boolean | undefined;
    private workflowFailure: WorkflowFailure | undefined;
    private cloudflare: CloudflareCollection | undefined;
    private stopReason: TrialStop = 'workflow';

    constructor(id: string, fleet: MixedFleet, operatorToken: string, signal: AbortSignal) {
        this.id = id;
        this.fleet = fleet;
        this.signal = signal;
        this.sessions = new CloudflareSessions('mixed-' + id + '-1', fleet.roster, operatorToken);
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
            startupMs: this.startupMs,
            cloudflarePlacement: this.sessions.placement,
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
        const start = performance.now();
        this.workflowFailure = await waitForRunner({ id, commit, fleet }, signal);
        if (this.workflowFailure) {
            return;
        }
        if (commit) {
            this.stopReason = 'capacity';
            if (!await isCloudflareIdle(signal)) {
                return;
            }
        }
        const startup = AbortSignal.any([signal, AbortSignal.timeout(fleet.total >= 30 ? 225000 : 150000)]);
        this.stopReason = 'run-token';
        await this.sessions.issueRunTokens(startup);
        this.stopReason = 'acquisition';
        if (!await this.sessions.start(startup)) {
            return;
        }
        this.startupMs = Math.round(performance.now() - start);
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
