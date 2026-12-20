import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { decodeALControlMessage, type ALOrderingReportPayload } from '../../../al-contracts/al-control.ts';
import type { ALWorkClaimRun } from '../../work/al-work-loop.ts';
import type { ALWorkOutcome } from '../../work/al-work-queue-port.ts';
import {
    toALOutboundMessageFence,
    type ALOutboundAdmissionStore,
    type ALOutboundCommitBundle
} from '../admission/al-outbound-admission-store.ts';
import type { ALOutboundMessageRuntime, ALOutboundRuntimeDiagnosticsSink } from '../al-outbound-message-runtime.ts';
import {
    AL_OUTBOUND_COMMIT_ATTEMPTS,
    type ALOutboundControlAdmission,
    type ALOutboundPendingControl
} from '../control/al-outbound-control-admission.ts';
import type { ALOutboundControlAdmissionResult } from '../control/read-al-outbound-recipient-proof.ts';
import {
    writeALOutboundControlAdmissionDiagnostic,
    type ALOutboundControlAdmissionPass
} from '../control/write-al-outbound-control-admission-diagnostic.ts';
import {
    toALOutboundOrderingReportCommit,
    validateALOutboundOrderingReportAdmission,
    type ALOutboundOrderingReportAdmissionRead,
    type ALOutboundOrderingReportCommit
} from './compute-al-outbound-ordering-report-admission.ts';

export interface ALOutboundOrderingReportAdmissionDependencies<TPrepared> {
    readonly admissionStore: ALOutboundAdmissionStore<TPrepared>;
    readonly clock: ALOutboundMessageRuntime.Clock;
    readonly diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined;
    /** Where a report that kept conflicting waits as work, beside the peer controls that lost their commit. */
    readonly pendingControls: Pick<ALOutboundControlAdmission<TPrepared>, 'retainPendingControl'>;
}

/**
 * The WS server's ordering report moving the shared head at a browser origin: the recipients it says the server sent
 * the sequence move to it, and the room-wide floor stops waiting on it. One conditional commit over the floor it read,
 * which every other report and WS-leg mint of the track moves (`toALOutboundOrderingReportCommit` states when it fences
 * the origin's version as well); a conflict starts a fresh read, and a report that runs out of
 * attempts is retained as work and replayed until its message's deadline, since the other carrier would otherwise keep
 * stamping the floor.
 */
export class ALOutboundOrderingReportAdmission<TPrepared> {
    private readonly dependencies: ALOutboundOrderingReportAdmissionDependencies<TPrepared>;

    constructor(dependencies: ALOutboundOrderingReportAdmissionDependencies<TPrepared>) {
        this.dependencies = dependencies;
    }

    /** A report, and when it reached its lane, so the wait for its turn is stated with its verdict. */
    async admit(control: ALMessage, arrivedAtMs: number): Promise<ALOutboundControlAdmissionResult> {
        return await this.admitStated(control, { kind: 'arrival', arrivedAtMs });
    }

    /** A retained report is replayed, in the run of the claim of its row, until it commits or its deadline passes. */
    async replay(payload: ALOutboundPendingControl, claimRun: ALWorkClaimRun): Promise<ALWorkOutcome> {
        if (payload.expiresAtMs <= this.dependencies.clock.nowMs()) {
            return { status: 'completed' };
        }
        const admitted = await this.admitStated(payload.msg, { kind: 'replay', claimRun });
        return { status: admitted.kind === 'pending-control' ? 'retry' : 'completed' };
    }

    private async admitStated(
        control: ALMessage,
        pass: ALOutboundControlAdmissionPass
    ): Promise<ALOutboundControlAdmissionResult> {
        const decoded = decodeALControlMessage(control).right;
        if (decoded?.type !== 'ordering-report') {
            return { kind: 'not-handled' };
        }
        const startedAtMs = this.dependencies.clock.nowMs();
        const admitted = await this.admitReport(control, decoded.payload);
        writeALOutboundControlAdmissionDiagnostic(this.dependencies.diagnostics, {
            control,
            parsed: decoded,
            admitted,
            pass,
            startedAtMs,
            settledAtMs: this.dependencies.clock.nowMs(),
            phases: undefined
        });
        return admitted;
    }

    private async admitReport(
        control: ALMessage,
        report: ALOrderingReportPayload
    ): Promise<ALOutboundControlAdmissionResult> {
        for (let attempt = 0; attempt < AL_OUTBOUND_COMMIT_ATTEMPTS; attempt += 1) {
            const result = await this.admitOnce(report);
            if (result !== 'conflict') {
                return result;
            }
        }
        await this.dependencies.pendingControls.retainPendingControl(
            control,
            'trusted-server',
            this.dependencies.clock.nowMs()
        );
        return { kind: 'pending-control' };
    }

    private async admitOnce(report: ALOrderingReportPayload): Promise<ALOutboundControlAdmissionResult | 'conflict'> {
        const { admissionStore, clock } = this.dependencies;
        const surface = await admissionStore.readOrderingReportAdmission(report);
        const read = { ...surface, report, nowMs: clock.nowMs() };
        const issues = validateALOutboundOrderingReportAdmission(read);
        if (issues.length > 0) {
            return { kind: 'rejected', reason: issues.map((issue) => issue.message).join('; ') };
        }
        const commit = toALOutboundOrderingReportCommit(read);
        if (commit.mutations.length === 0) {
            return { kind: 'duplicate', reason: 'AL ordering report moves no position of its track' };
        }
        const status = await admissionStore.commitBundle(toOrderingReportCommitBundle(read, commit));
        if (status === 'committed') {
            return { kind: 'committed' };
        }
        return status === 'conflict' ? 'conflict' : { kind: 'rejected', reason: 'AL ordering report commit expired' };
    }
}

function toOrderingReportCommitBundle<TPrepared>(
    read: ALOutboundOrderingReportAdmissionRead,
    commit: ALOutboundOrderingReportCommit
): ALOutboundCommitBundle<TPrepared> {
    const { report } = read;
    return {
        senderId: report.originPeerId,
        expectedVersion: read.clientRecord?.version,
        fencesSender: commit.fencesSender,
        message: toALOutboundMessageFence(report, read.messageVersion, read.stored?.reference.expiresAtMs),
        mutations: commit.mutations,
        durableEffects: [],
        endedTimeoutEffectIds: [],
        endedSends: []
    };
}
