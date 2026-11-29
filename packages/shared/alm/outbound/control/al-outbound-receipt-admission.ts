import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { decodeALControlMessage, type ALReceiptPayload } from '../../../al-contracts/al-control.ts';
import type { ALWorkClaimRun } from '../../work/al-work-handler.ts';
import type { ALWorkOutcome } from '../../work/al-work-queue-port.ts';
import {
    toALOutboundMessageFence,
    type ALOutboundAdmissionStore,
    type ALOutboundCommitBundle
} from '../admission/al-outbound-admission-store.ts';
import {
    writeALOutboundRuntimeDiagnostic,
    type ALOutboundMessageRuntime,
    type ALOutboundRuntimeDiagnosticsSink,
    type ALOutboundSettlementEmitter
} from '../al-outbound-message-runtime.ts';
import { toALOutboundPendingControlId } from '../al-outbound-pending-admission.ts';
import {
    ALOutboundControlAdmissionTiming,
    withALOutboundControlAdmissionPhase
} from './al-outbound-control-admission-timing.ts';
import {
    AL_OUTBOUND_COMMIT_ATTEMPTS,
    type ALOutboundControlAdmission,
    type ALOutboundPendingControl
} from './al-outbound-control-admission.ts';
import {
    computeALOutboundReceiptAdmission,
    isALOutboundTerminalReceipt,
    toALOutboundReceiptMutation,
    toALOutboundReceiptSettlement,
    toALOutboundReceiptTrackMutations,
    validateALOutboundReceiptAdmission,
    type ALOutboundReceiptAdmissionRead,
    type ALOutboundReceiptWrite
} from './compute-al-outbound-receipt-admission.ts';
import type { ALOutboundControlAdmissionResult } from './read-al-outbound-recipient-proof.ts';
import { toALOutboundReceiptConfirmationDiagnostic } from './to-al-outbound-receipt-confirmation-diagnostic.ts';
import { writeALOutboundControlAdmissionDiagnostic } from './write-al-outbound-control-admission-diagnostic.ts';
import { toALOutboundEndedTimeoutEffectIds } from './write-al-outbound-timeout-completions.ts';

export interface ALOutboundReceiptAdmissionDependencies<TPrepared> {
    readonly admissionStore: ALOutboundAdmissionStore<TPrepared>;
    readonly clock: ALOutboundMessageRuntime.Clock;
    readonly settlements: ALOutboundSettlementEmitter;
    readonly diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined;
    /** Where a receipt that kept conflicting waits as work, beside the peer controls that lost their commit. */
    readonly pendingControls: Pick<ALOutboundControlAdmission<TPrepared>, 'retainPendingControl'>;
}

/** One commit attempt of a receipt, numbered from 1, with the admission's timing when it is timed. */
interface ALOutboundReceiptAdmissionAttempt {
    readonly control: ALMessage;
    readonly receipt: ALReceiptPayload;
    readonly attempt: number;
    readonly timing: ALOutboundControlAdmissionTiming | undefined;
}

/**
 * A server receipt moving a receipt row: at the origin, and at the WS server for its own pending row of
 * an outbox-fanned message. At a browser origin whose carriers share their heads, an `admitted` receipt
 * also moves the recipients it names on the shared head and resolves the room floor (S4ii-R7). One
 * conditional commit fenced on the message's version, and on the origin's version only when it reads those shared-head
 * rows (ruling 26); a conflict starts a fresh read, and the few attempts
 * bound a receipt racing the origin's own writes. A receipt that runs out of them is retained as work and
 * replayed until its deadline, since the row would otherwise keep waiting on acknowledgements the receipt
 * already counted.
 */
export class ALOutboundReceiptAdmission<TPrepared> {
    private readonly dependencies: ALOutboundReceiptAdmissionDependencies<TPrepared>;

    constructor(dependencies: ALOutboundReceiptAdmissionDependencies<TPrepared>) {
        this.dependencies = dependencies;
    }

    /** The receipt control message itself, so its verdict is stated under the id of that control. */
    async admit(control: ALMessage): Promise<ALOutboundControlAdmissionResult> {
        return await this.admitStated(control, undefined);
    }

    /** Admits a receipt and states its verdict with how it ran: on arrival, or in a work claim's run. */
    private async admitStated(
        control: ALMessage,
        claimRun: ALWorkClaimRun | undefined
    ): Promise<ALOutboundControlAdmissionResult> {
        const decoded = decodeALControlMessage(control).right;
        if (decoded?.type !== 'receipt') {
            return { kind: 'not-handled' };
        }
        const timing = this.createTiming(control);
        const admitted = await this.admitReceipt(control, decoded.payload, timing);
        writeALOutboundControlAdmissionDiagnostic(this.dependencies.diagnostics, {
            control,
            parsed: decoded,
            admitted,
            claimRun,
            timing: timing?.toFields()
        });
        return admitted;
    }

    /** Measurement build: a lane without a diagnostics sink times nothing. */
    private createTiming(control: ALMessage): ALOutboundControlAdmissionTiming | undefined {
        if (this.dependencies.diagnostics === undefined) {
            return undefined;
        }
        return new ALOutboundControlAdmissionTiming({
            effectId: toALOutboundPendingControlId(control),
            nowMs: () => this.dependencies.clock.nowMs(),
            getReadOperationCount: () => this.dependencies.admissionStore.getReadOperationCount()
        });
    }

    private async admitReceipt(
        control: ALMessage,
        receipt: ALReceiptPayload,
        timing: ALOutboundControlAdmissionTiming | undefined
    ): Promise<ALOutboundControlAdmissionResult> {
        for (let attempt = 0; attempt < AL_OUTBOUND_COMMIT_ATTEMPTS; attempt += 1) {
            const result = await this.admitOnce({ control, receipt, attempt: attempt + 1, timing });
            if (result !== 'conflict') {
                return result;
            }
        }
        timing?.park('receipt-conflicts');
        await withALOutboundControlAdmissionPhase(
            timing,
            'retain',
            () =>
                this.dependencies.pendingControls.retainPendingControl(
                    control,
                    'trusted-server',
                    this.dependencies.clock.nowMs()
                )
        );
        return { kind: 'pending-control' };
    }

    /** A retained receipt is replayed, in the run of the claim of its row, until it commits or its deadline passes. */
    async replay(payload: ALOutboundPendingControl, claimRun: ALWorkClaimRun): Promise<ALWorkOutcome> {
        if (payload.expiresAtMs <= this.dependencies.clock.nowMs()) {
            return { status: 'completed' };
        }
        const admitted = await this.admitStated(payload.msg, claimRun);
        return { status: admitted.kind === 'pending-control' ? 'retry' : 'completed' };
    }

    private async admitOnce(
        input: ALOutboundReceiptAdmissionAttempt
    ): Promise<ALOutboundControlAdmissionResult | 'conflict'> {
        const { control, receipt, attempt, timing } = input;
        const { admissionStore, clock, diagnostics, settlements } = this.dependencies;
        const surface = await withALOutboundControlAdmissionPhase(
            timing,
            'read',
            () => admissionStore.readReceiptAdmission(receipt)
        );
        const candidate = computeALOutboundReceiptAdmission({ ...surface, receipt, nowMs: clock.nowMs() });
        const issues = validateALOutboundReceiptAdmission(candidate);
        if (issues.length > 0 || candidate.write === undefined) {
            if (diagnostics !== undefined) {
                writeALOutboundRuntimeDiagnostic(
                    diagnostics,
                    toALOutboundReceiptConfirmationDiagnostic({
                        control,
                        candidate,
                        attempt,
                        commitOutcome: 'not-attempted',
                        settlement: undefined
                    })
                );
            }
            return { kind: 'rejected', reason: issues.map((issue) => issue.message).join('; ') };
        }
        const bundle = toReceiptCommitBundle<TPrepared>(candidate.read, candidate.write);
        const status = await withALOutboundControlAdmissionPhase(
            timing,
            'commit',
            () => admissionStore.commitBundle(bundle)
        );
        const settlement = status === 'committed'
            ? toALOutboundReceiptSettlement(candidate.read, candidate.write, control.id.traceId)
            : undefined;
        // Snapshot the exact fact before an external settlement sink can mutate its retained arrays.
        const confirmation = diagnostics === undefined ? undefined : toALOutboundReceiptConfirmationDiagnostic({
            control,
            candidate,
            attempt,
            commitOutcome: status,
            settlement
        });
        if (settlement !== undefined) {
            settlements(settlement);
        }
        if (confirmation !== undefined) {
            writeALOutboundRuntimeDiagnostic(diagnostics, confirmation);
        }
        if (settlement !== undefined) {
            return { kind: 'committed' };
        }
        return status === 'conflict' ? 'conflict' : { kind: 'rejected', reason: 'AL receipt commit expired' };
    }
}

/**
 * The receipt's row and the shared-head rows it moves, and, when the sender still waits on the server to first answer
 * for the message, the end of that wait and its timer: any receipt proves the server has the message. A terminal
 * receipt also ends the message: its row stays as the final snapshot, its timer and repair count go, and its sent row
 * is marked.
 */
function toReceiptCommitBundle<TPrepared>(
    read: ALOutboundReceiptAdmissionRead,
    write: ALOutboundReceiptWrite
): ALOutboundCommitBundle<TPrepared> {
    const { receipt, stored } = read;
    const terminal = isALOutboundTerminalReceipt(read, write);
    const messageEnd = stored !== undefined && terminal
        ? [
            { kind: 'end-sent-message', stored } as const,
            { kind: 'delete-repair-attempt', msgId: receipt.msgId } as const
        ]
        : [];
    const waitEnd = read.firstHopWait === undefined
        ? []
        : [{ kind: 'delete-first-hop-wait', msgId: receipt.msgId } as const];
    const endedTimeoutEffectIds = toALOutboundEndedTimeoutEffectIds(
        terminal ? read.pending : undefined,
        read.firstHopWait
    );
    return {
        senderId: receipt.originPeerId,
        expectedVersion: read.clientRecord?.version,
        // Only the shared-head positions an admitted receipt answers are rows the sender's other messages share.
        fencesSender: read.trackPositions !== undefined,
        message: toALOutboundMessageFence(receipt, read.messageVersion, stored?.reference.expiresAtMs),
        mutations: [
            toALOutboundReceiptMutation(write, receipt),
            ...toALOutboundReceiptTrackMutations(read.trackPositions, write),
            ...waitEnd,
            ...messageEnd
        ],
        durableEffects: [],
        endedTimeoutEffectIds
    };
}
