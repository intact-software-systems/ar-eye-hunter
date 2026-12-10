import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALReceiptPayload } from '../../../al-contracts/al-control.ts';
import { toALMessageTrace, type ALMessageTrace } from '../../../al-contracts/trace/to-al-message-trace.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
import type {
    ALOutboundCommitBundleOutcome,
    ALOutboundSettlementFact
} from '../al-outbound-message-runtime.ts';
import type { ALOutboundReceiptAdmissionCandidate } from './compute-al-outbound-receipt-admission.ts';

/** The receipt control's own trace and correlation close it; its trace is the one of the message it confirms. */
export interface ALOutboundReceiptConfirmationDiagnostic extends ALMessageTrace {
    readonly kind: 'receipt-confirmation';
    readonly msgId: string;
    readonly typeId: string;
    readonly controlSenderId: string;
    readonly targetMsgId: string;
    readonly originPeerId: string;
    readonly expectedRecipientPeerIds: readonly string[];
    readonly confirmedRecipientPeerIds: readonly string[];
    /** The decoded server audience revision, not the sender's CAS version. */
    readonly snapshotVersion: number;
    readonly phase: ALReceiptPayload['phase'];
    readonly observedAtEpochMs: number;
    /** The local clock captured by this attempt's existing read/compute boundary. */
    readonly admissionAtMs: number;
    readonly attempt: number;
    readonly senderVersion: number | null;
    readonly pendingBefore: ALOutboundPendingAckSnapshot | null;
    /** The computed write candidate; no persisted-after read is performed. */
    readonly candidateAfter: ALOutboundPendingAckSnapshot | null;
    readonly candidateExpiresAtMs: number | null;
    readonly commitOutcome: ALOutboundCommitBundleOutcome;
    /** The logical fact passed to the emitter on commit, before carrier/lane/time stamping. */
    /** The diagnostic's own trailing trace names the request, so the snapshot omits the fact's. */
    readonly settlement: Omit<Extract<ALOutboundSettlementFact, { kind: 'acknowledgement'; }>, 'traceId'> | null;
}

export interface ALOutboundReceiptConfirmationDiagnosticInput {
    readonly control: ALMessage;
    readonly candidate: ALOutboundReceiptAdmissionCandidate;
    readonly attempt: number;
    readonly commitOutcome: ALOutboundCommitBundleOutcome;
    readonly settlement: ALOutboundSettlementFact | undefined;
}

export function toALOutboundReceiptConfirmationDiagnostic(
    input: ALOutboundReceiptConfirmationDiagnosticInput
): ALOutboundReceiptConfirmationDiagnostic {
    const { read, write } = input.candidate;
    const { receipt } = read;
    return Object.freeze({
        kind: 'receipt-confirmation',
        msgId: input.control.id.msgId,
        typeId: input.control.payload.typeId,
        controlSenderId: input.control.id.senderId,
        targetMsgId: receipt.msgId,
        originPeerId: receipt.originPeerId,
        expectedRecipientPeerIds: Object.freeze([...receipt.expectedRecipientPeerIds]),
        confirmedRecipientPeerIds: Object.freeze([...receipt.confirmedRecipientPeerIds]),
        snapshotVersion: receipt.snapshotVersion,
        phase: receipt.phase,
        observedAtEpochMs: receipt.observedAtEpochMs,
        admissionAtMs: read.nowMs,
        attempt: input.attempt,
        senderVersion: read.clientRecord?.version ?? null,
        pendingBefore: toReceiptSnapshot(read.pending),
        candidateAfter: toReceiptSnapshot(write?.value),
        candidateExpiresAtMs: write?.expireAtTimestamp ?? null,
        commitOutcome: input.commitOutcome,
        settlement: toReceiptSettlementSnapshot(input.settlement),
        ...toALMessageTrace(input.control)
    });
}

function toReceiptSnapshot(pending: ALOutboundPendingAckSnapshot | undefined): ALOutboundPendingAckSnapshot | null {
    return pending === undefined ? null : Object.freeze({
        msgId: pending.msgId,
        mode: pending.mode,
        expectedPeerIds: Object.freeze([...pending.expectedPeerIds]),
        ackedPeerIds: Object.freeze([...pending.ackedPeerIds]),
        outsideAudiencePeerIds: Object.freeze([...pending.outsideAudiencePeerIds]),
        refusedPeers: Object.freeze(pending.refusedPeers.map((refusal) => Object.freeze({ ...refusal }))),
        timeoutMs: pending.timeoutMs,
        maxAttempts: pending.maxAttempts,
        attempts: pending.attempts,
        deadlineAtMs: pending.deadlineAtMs,
        firstAttempt: pending.firstAttempt === null ? null : Object.freeze({ ...pending.firstAttempt })
    });
}

function toReceiptSettlementSnapshot(
    settlement: ALOutboundSettlementFact | undefined
): ALOutboundReceiptConfirmationDiagnostic['settlement'] {
    return settlement?.kind !== 'acknowledgement' ? null : Object.freeze({
        kind: settlement.kind,
        msgId: settlement.msgId,
        mode: settlement.mode,
        expectedRecipientPeerIds: Object.freeze([...settlement.expectedRecipientPeerIds]),
        confirmedRecipientPeerIds: Object.freeze([...settlement.confirmedRecipientPeerIds]),
        unconfirmedRecipientPeerIds: Object.freeze([...settlement.unconfirmedRecipientPeerIds]),
        refusedRecipientPeerIds: Object.freeze([...settlement.refusedRecipientPeerIds]),
        outsideAudienceRecipientPeerIds: Object.freeze([...settlement.outsideAudienceRecipientPeerIds]),
        confirmedHopPeerIds: Object.freeze([...settlement.confirmedHopPeerIds]),
        unconfirmedHopPeerIds: Object.freeze([...settlement.unconfirmedHopPeerIds]),
        complete: settlement.complete
    });
}
