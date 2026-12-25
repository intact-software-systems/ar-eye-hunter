import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALParsedControlMessage } from '../../../al-contracts/al-control.ts';
import { toALMessageTrace } from '../../../al-contracts/trace/to-al-message-trace.ts';
import type { ALWorkClaimRun } from '../../work/al-work-loop.ts';
import {
    writeALOutboundRuntimeDiagnostic,
    type ALOutboundRuntimeDiagnosticsSink
} from '../al-outbound-message-runtime.ts';
import { controlTargetMsgId } from '../compute-al-outbound-control-admission.ts';
import type { ALOutboundControlAdmissionResult } from './read-al-outbound-recipient-proof.ts';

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
}

/** Every carrier discards the verdict on a control, so the diagnostics sink is the only place it is kept. */
export function writeALOutboundControlAdmissionDiagnostic(
    diagnostics: ALOutboundRuntimeDiagnosticsSink | undefined,
    input: ALOutboundControlAdmissionDiagnosticInput
): void {
    const { control, parsed, admitted, pass } = input;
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
        durationMs: Math.max(0, input.settledAtMs - input.startedAtMs),
        ...(pass.kind === 'arrival' ? { turnWaitMs: Math.max(0, input.startedAtMs - pass.arrivedAtMs) } : {}),
        ...toNackMissingSeqBounds(parsed)
    });
}

/** The bounds of the sequences a NACK asks for: its ranges are sorted and disjoint, so the first and last hold them. */
function toNackMissingSeqBounds(
    parsed: ALParsedControlMessage
): Readonly<{ nackMissingFromSeq?: number; nackMissingThroughSeq?: number; }> {
    const ranges = parsed.type === 'nack' ? parsed.payload.missingRanges ?? [] : [];
    const last = ranges.at(-1);
    return last === undefined ? {} : { nackMissingFromSeq: ranges[0].from, nackMissingThroughSeq: last.to };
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
