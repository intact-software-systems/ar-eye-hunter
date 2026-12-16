import type { ALDeliveryCarrier } from '../../../al-contracts/al-control-value-codec.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';
import type { ALInboundCommitBundle } from '../al-inbound-admission-store.ts';
import {
    recordALInboundDiagnostic,
    type ALInboundOrderingSkipReason,
    type ALInboundRuntimeDiagnosticsSink
} from '../al-inbound-runtime-diagnostics.ts';

/** One run of passed sequences of a track, and why they were passed. */
export interface ALInboundOrderingSkip {
    readonly trackKey: string;
    readonly fromSeq: number;
    readonly throughSeq: number;
    readonly reason: ALInboundOrderingSkipReason;
}

/** The lane that passed the sequences, and the carrier of the track's copies it read. */
export interface ALInboundOrderingSkipStatement {
    readonly workerId: string;
    readonly carrier: ALDeliveryCarrier;
    readonly skips: readonly ALInboundOrderingSkip[];
}

/** States each skip a committed write passed, in sequence order. */
export function recordALInboundOrderingSkips(
    sink: ALInboundRuntimeDiagnosticsSink | undefined,
    statement: ALInboundOrderingSkipStatement
): void {
    for (const skip of statement.skips) {
        recordALInboundDiagnostic(sink, {
            kind: 'ordering-skip',
            workerId: statement.workerId,
            ...skip,
            carrier: statement.carrier
        });
    }
}

/** A committed admission, read by the lane that wrote it, for the held copies it deleted. */
export interface ALInboundReplacedHeldCopiesStatement {
    readonly workerId: string;
    readonly carrier: ALDeliveryCarrier;
    readonly orderingObserver: ALOrderingObserver;
    readonly bundle: ALInboundCommitBundle;
}

/**
 * After the commit, at a session: each held copy the admission deleted because a newer message of its supersedence key
 * replaced it is a sequence the track will pass (D1109). The WS server states none.
 */
export function recordALInboundReplacedHeldCopies(
    sink: ALInboundRuntimeDiagnosticsSink | undefined,
    statement: ALInboundReplacedHeldCopiesStatement
): void {
    if (statement.orderingObserver === 'every-track') {
        return;
    }
    const deleted = statement.bundle.mutations.flatMap((mutation) =>
        mutation.kind === 'delete-buffered' ? [mutation] : []
    );
    recordALInboundOrderingSkips(sink, {
        workerId: statement.workerId,
        carrier: statement.carrier,
        skips: deleted.flatMap((mutation) =>
            toALInboundOrderingSkips(mutation.trackKey, [mutation.seq], 'held-message-replaced')
        )
    });
}

/** The sequences `seqs` as runs of consecutive sequences, each passed for `reason`. */
export function toALInboundOrderingSkips(
    trackKey: string,
    seqs: readonly number[],
    reason: ALInboundOrderingSkipReason
): readonly ALInboundOrderingSkip[] {
    const skips: ALInboundOrderingSkip[] = [];
    for (const seq of [...seqs].sort((a, b) => a - b)) {
        const last = skips.at(-1);
        if (last !== undefined && last.throughSeq + 1 === seq) {
            skips[skips.length - 1] = { ...last, throughSeq: seq };
        }
        else {
            skips.push({ trackKey, fromSeq: seq, throughSeq: seq, reason });
        }
    }
    return skips;
}
