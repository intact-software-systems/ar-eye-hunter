import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALNackPayload, ALParsedControlMessage, ALReceiptPayload } from '../../../al-contracts/al-control.ts';
import type { ALReceiptProofRefusal } from '../../../al-contracts/receipt-proof/al-receipt-proof.ts';
import { toALMessageTrace, type ALMessageTrace } from '../../../al-contracts/trace/to-al-message-trace.ts';
import type { IndexedDbTransactionTimings } from '../../../persistence/indexed-db-transaction-timings.ts';
import type { ALWorkClaimRun } from '../../work/al-work-loop.ts';
import {
    writeALOutboundRuntimeDiagnostic,
    type ALOutboundRuntimeDiagnosticsSink
} from '../al-outbound-message-runtime.ts';
import { controlTargetMsgId } from '../compute-al-outbound-control-admission.ts';
import type { ALOutboundControlAdmissionResult } from './read-al-outbound-recipient-proof.ts';

/** The verdict of one control's admission, which every carrier discards: the diagnostics sink is where it is kept. */
export type ALOutboundControlAdmissionDiagnostic =
    & Readonly<{
        kind: 'control-admission';
        /** The control message's own id: the join key to the inbound `admission-outcome` that routed it. */
        msgId: string;
        typeId: string;
        /** The outbound message this control answers. */
        targetMsgId: string;
        outcome: ALOutboundControlAdmissionResult['kind'];
        /** The reasons of a `rejected` or `duplicate` outcome, or `none` for every other outcome. */
        reason: string;
        /**
         * The receipt's phase, present exactly when the control is a WS server receipt: no other control has one,
         * so absence means "not a receipt" rather than a missing phase.
         */
        phase?: ALReceiptPayload['phase'];
        /** The NACK's own reason, present exactly when the control is a NACK. */
        nackReason?: ALNackPayload['reason'];
        /** The track a NACK asks about, present exactly when the NACK names one (a gap's). */
        nackOrderingKey?: string;
        /** Which request for its sequences a gap NACK is, present exactly when the NACK carries one (a gap's). */
        nackGapRequestNumber?: number;
        /** The recipient the NACK speaks for; this and the next are present exactly when the control is a NACK. */
        nackLogicalRecipientPeerId?: string;
        /** The peer that sent the NACK: its recipient, or the relay that forwarded it. */
        nackFromPeerId?: string;
        /** The number of the gap NACK a repair travels with, present exactly when the repair carries one. */
        repairGapRequestNumber?: number;
        /** The peer that asked for the repair, present exactly when the control is a repair: it names no recipient. */
        repairFromPeerId?: string;
        /** Why the control's proof was refused; this and the next two are present exactly when one was. */
        proofRefusal?: ALReceiptProofRefusal['kind'];
        /** The recipient the refused control spoke for. */
        claimedRecipientPeerId?: string;
        /** The peer the refused control arrived from. */
        channelPeerId?: string;
        /**
         * How the admission ran: on the control's arrival, or as a replay of the work row a control that parked
         * left, claimed by `expedite()` into the running batch or by a batch's own selection.
         */
        admission: 'direct' | 'expedited' | 'replay';
        /** Which run of its claim the replay is, from 1; present exactly when the admission is not direct. */
        run?: number;
        /** What the admission cost: from its start, after any turn it waited for, to its verdict. */
        durationMs: number;
        /**
         * How long a direct admission waited from the control's arrival at its lane for the running batch's turn;
         * present exactly when the admission is direct. A replay ran in a claim, not a turn.
         */
        turnWaitMs?: number;
    }>
    /**
     * Where a peer control's admission spent its `durationMs`; present together exactly when the control is a peer's
     * (an ACK, NACK or repair), and absent for a server's receipt or ordering report, whose admission is not split.
     */
    & Partial<ALOutboundControlAdmissionPhases.Fields>
    /** The control's own trace and correlation; a receipt and an ACK carry the trace of the message they answer. */
    & ALMessageTrace;

/** The phases a control admission's duration is split into. */
type ALOutboundControlAdmissionPhase = 'authorityRead' | 'decisionRead' | 'recipientProof' | 'commit' | 'retain';

export namespace ALOutboundControlAdmissionPhases {
    export interface Input {
        readonly nowMs: () => number;
        readonly getReadOperationCount: () => number;
        /** The page's recorder of IndexedDB transactions; undefined when its diagnostics are off. */
        readonly transactionTimings: IndexedDbTransactionTimings | undefined;
    }

    /** One control admission's duration split by phase; the six durations sum to the admission's `durationMs`. */
    export interface Fields {
        /** The repair authority's reads: the message the control names and, for a room send, its repair plan. */
        readonly authorityReadDurationMs: number;
        /** Every attempt's decision surface and effect slots, read outside its commit. */
        readonly decisionReadDurationMs: number;
        /** The proof of who spoke a recipient's control, read once for the admission. */
        readonly recipientProofDurationMs: number;
        /** Every conditional write the attempts opened, from its start to its settlement, lost ones included. */
        readonly commitDurationMs: number;
        /** The work row a control that lost every commit is retained as, and the answer read from it. */
        readonly retainDurationMs: number;
        /** What no phase covers: decoding, compute, validate, settlement statements, and turns between awaits. */
        readonly otherDurationMs: number;
        /** Admission-store round trips observed while the read phases ran, as `commit-phases` counts them. */
        readonly readOperationCount: number;
        /** The conditional writes the attempts opened: above one, an attempt lost its write race. */
        readonly commitAttemptCount: number;
        /**
         * The page's IndexedDB transactions while the admission ran, present exactly when the page records them:
         * whether its reads and commits waited behind other transactions on the database, and behind which stores.
         */
        readonly transactionWindow?: IndexedDbTransactionTimings.Window;
    }
}

/**
 * Splits one control admission's duration into the phases it awaited, so a slow admission says whether its store's
 * reads, its commits, its retained row or its repair plan spent the time. It times and counts only: no phase's result
 * passes through it changed.
 */
export class ALOutboundControlAdmissionPhases {
    private readonly input: ALOutboundControlAdmissionPhases.Input;
    /** Where the admission's transaction window starts: where its phases were created, before its first read. */
    private readonly windowStartedAtMs: number;
    private readonly durationsMs: Record<ALOutboundControlAdmissionPhase, number> = {
        authorityRead: 0,
        decisionRead: 0,
        recipientProof: 0,
        commit: 0,
        retain: 0
    };
    private readOperationCount = 0;
    private commitAttemptCount = 0;

    constructor(input: ALOutboundControlAdmissionPhases.Input) {
        this.input = input;
        this.windowStartedAtMs = input.nowMs();
    }

    async withAuthorityRead<T>(read: () => Promise<T>): Promise<T> {
        return await this.withReadPhase('authorityRead', read);
    }

    async withDecisionRead<T>(read: () => Promise<T>): Promise<T> {
        return await this.withReadPhase('decisionRead', read);
    }

    async withRecipientProof<T>(read: () => Promise<T>): Promise<T> {
        return await this.withReadPhase('recipientProof', read);
    }

    async withCommit<T>(commit: () => Promise<T>): Promise<T> {
        this.commitAttemptCount += 1;
        return await this.withPhase('commit', commit);
    }

    async withRetain<T>(retain: () => Promise<T>): Promise<T> {
        return await this.withPhase('retain', retain);
    }

    /** The phases of an admission that took `durationMs` in all; what they do not cover is `otherDurationMs`. */
    toFields(durationMs: number): ALOutboundControlAdmissionPhases.Fields {
        const { authorityRead, decisionRead, recipientProof, commit, retain } = this.durationsMs;
        const { transactionTimings } = this.input;
        return {
            authorityReadDurationMs: authorityRead,
            decisionReadDurationMs: decisionRead,
            recipientProofDurationMs: recipientProof,
            commitDurationMs: commit,
            retainDurationMs: retain,
            otherDurationMs: Math.max(0, durationMs - authorityRead - decisionRead - recipientProof - commit - retain),
            readOperationCount: this.readOperationCount,
            commitAttemptCount: this.commitAttemptCount,
            ...(transactionTimings === undefined
                ? {}
                : { transactionWindow: this.summarizeTransactions(transactionTimings) })
        };
    }

    private summarizeTransactions(transactionTimings: IndexedDbTransactionTimings): IndexedDbTransactionTimings.Window {
        const nowMs = this.input.nowMs();
        return transactionTimings.summarize({ startMs: this.windowStartedAtMs, endMs: nowMs, clockNowMs: nowMs });
    }

    private async withReadPhase<T>(phase: ALOutboundControlAdmissionPhase, read: () => Promise<T>): Promise<T> {
        const operationsBefore = this.input.getReadOperationCount();
        try {
            return await this.withPhase(phase, read);
        }
        finally {
            this.readOperationCount += this.input.getReadOperationCount() - operationsBefore;
        }
    }

    private async withPhase<T>(phase: ALOutboundControlAdmissionPhase, run: () => Promise<T>): Promise<T> {
        const startedAtMs = this.input.nowMs();
        try {
            return await run();
        }
        finally {
            this.durationsMs[phase] += Math.max(0, this.input.nowMs() - startedAtMs);
        }
    }
}

/**
 * How one admission of a control ran: on the control's arrival at its lane, which may have waited for the running
 * batch's turn, or as the replay of the work row a control that parked left, in a work claim's run.
 */
export type ALOutboundControlAdmissionPass =
    | Readonly<{ kind: 'arrival'; arrivedAtMs: number; }>
    | Readonly<{ kind: 'replay'; claimRun: ALWorkClaimRun; }>;

export interface ALOutboundControlAdmissionDiagnosticInput {
    /** The control message itself: its id is the join key to the inbound `admission-outcome` that routed it. */
    readonly control: ALMessage;
    /** The control as its admission decoded it: it names the outbound message it answers. */
    readonly parsed: ALParsedControlMessage;
    readonly admitted: ALOutboundControlAdmissionResult;
    readonly pass: ALOutboundControlAdmissionPass;
    /** When the admission began, after any turn it waited for, and when its verdict settled, on the owner's clock. */
    readonly startedAtMs: number;
    readonly settledAtMs: number;
    /** How a peer control's admission split its duration; undefined for a server's receipt or ordering report. */
    readonly phases: ALOutboundControlAdmissionPhases | undefined;
}

/** Every carrier discards the verdict on a control, so the diagnostics sink is the only place it is kept. */
export function writeALOutboundControlAdmissionDiagnostic(
    diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined,
    input: ALOutboundControlAdmissionDiagnosticInput
): void {
    const { control, parsed, admitted, pass } = input;
    const durationMs = Math.max(0, input.settledAtMs - input.startedAtMs);
    writeALOutboundRuntimeDiagnostic(diagnostics, {
        kind: 'control-admission',
        msgId: control.id.msgId,
        typeId: control.payload.typeId,
        targetMsgId: controlTargetMsgId(parsed),
        outcome: admitted.kind,
        reason: admitted.kind === 'rejected' || admitted.kind === 'duplicate' ? admitted.reason : 'none',
        // Straight after the reason, so a match on `typeId`, `targetMsgId`, `outcome`, `reason` and then a receipt's
        // `phase`, a NACK's reason, track, request number, recipient and sender, or a repair's request number and
        // requester in their emitted order finds it; how the admission ran and the trace append after them all.
        ...(parsed.type === 'receipt' ? { phase: parsed.payload.phase } : {}),
        ...(parsed.type === 'nack' ? { nackReason: parsed.payload.reason } : {}),
        ...(parsed.type === 'nack' && parsed.payload.orderingKey !== undefined
            ? { nackOrderingKey: parsed.payload.orderingKey }
            : {}),
        ...(parsed.type === 'nack' && parsed.payload.gapRequestNumber !== undefined
            ? { nackGapRequestNumber: parsed.payload.gapRequestNumber }
            : {}),
        ...(parsed.type === 'nack'
            ? {
                nackLogicalRecipientPeerId: parsed.payload.logicalRecipientPeerId,
                nackFromPeerId: parsed.payload.fromPeerId
            }
            : {}),
        ...(parsed.type === 'repair' && parsed.payload.gapRequestNumber !== undefined
            ? { repairGapRequestNumber: parsed.payload.gapRequestNumber }
            : {}),
        // A repair names no recipient it speaks for: the peer that asked is its requester.
        ...(parsed.type === 'repair' ? { repairFromPeerId: parsed.payload.fromPeerId } : {}),
        ...(admitted.kind === 'rejected' && admitted.proofRefusal !== undefined
            ? {
                proofRefusal: admitted.proofRefusal.kind,
                claimedRecipientPeerId: admitted.proofRefusal.claimedRecipientPeerId,
                channelPeerId: admitted.proofRefusal.channelPeerId
            }
            : {}),
        ...toALOutboundControlAdmissionRun(pass),
        ...toALMessageTrace(control),
        // After the trace, so every match above still finds the event: what the admission cost, and its turn's wait.
        durationMs,
        ...(pass.kind === 'arrival' ? { turnWaitMs: Math.max(0, input.startedAtMs - pass.arrivedAtMs) } : {}),
        // Last, so every match above still finds the event: where that duration went.
        ...input.phases?.toFields(durationMs)
    });
}

interface ALOutboundDirectControlAdmissionRun {
    readonly admission: 'direct';
}

interface ALOutboundReplayedControlAdmissionRun {
    readonly admission: 'expedited' | 'replay';
    readonly run: number;
}

type ALOutboundControlAdmissionRun = ALOutboundDirectControlAdmissionRun | ALOutboundReplayedControlAdmissionRun;

/** Direct on the control's arrival; a replay's run states whether `expedite()` claimed its row, and which run it is. */
function toALOutboundControlAdmissionRun(pass: ALOutboundControlAdmissionPass): ALOutboundControlAdmissionRun {
    if (pass.kind === 'arrival') {
        return { admission: 'direct' };
    }
    return { admission: pass.claimRun.expedited ? 'expedited' : 'replay', run: pass.claimRun.run };
}
