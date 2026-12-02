import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { decodeNonBlankText, decodeRecord } from '../../../runtime/decode-runtime-result-values.ts';

import { ALM_INBOUND_DIAGNOSTICS_TOPIC } from '../alm-conformance-diagnostic-waits.ts';
import { PUBLICATION_WORKLOAD_APPLICATION_DISPOSITIONS } from './create-publication-workload-exclusion-gates.ts';
import { resolvePublicationWorkloadArrivalRows } from './decode-publication-workload-arrivals.ts';
import { PUBLICATION_WORKLOAD_FRAME_TYPE_ID } from './to-publication-workload-payload.ts';

/**
 * The members a granted topic excludes, in the order a room hands them out: one holds `subscribe` and never subscribes,
 * the other holds no grant.
 */
export const PUBLICATION_WORKLOAD_EXCLUDED_ROLES = ['unsubscribed-holder', 'non-holder'] as const;

export type PublicationWorkloadExcludedRole = typeof PUBLICATION_WORKLOAD_EXCLUDED_ROLES[number];

/** What one excluded member's page left: every row of the recorder's `events.jsonl`, its own and others'. */
export interface PublicationWorkloadExcludedResults {
    readonly agentId: string;
    readonly role: PublicationWorkloadExcludedRole;
    readonly eventRows: readonly ApiJsonValue[];
}

/**
 * What an excluded member's page did with the frames. `recordedCopies` counts rows; the other three count frames, each
 * once by its message id. The recipe's gates hold `recordedCopies` and `deliveredFrames` at 0; the others are reported
 * only. A page records a frame it admitted
 * only where its ALM diagnostics are on, as an excluded member's are.
 */
export interface PublicationWorkloadExcludedFigures {
    readonly agentId: string;
    readonly role: PublicationWorkloadExcludedRole;
    /**
     * The rows of copies of the frame type on the page's inbound log, the copies a listener of the application got:
     * one per copy logged, so a frame logged twice counts twice.
     */
    readonly recordedCopies: number;
    /** Frames the page admitted: an `admission-outcome` of `committed`. A relay that only forwards admits too. */
    readonly receivedFrames: number;
    /** Frames whose dispatch the page took toward its application: a dispatch decision past the delivery check. */
    readonly deliveredFrames: number;
    /** Admitted frames the page never dispatched toward its application. */
    readonly undeliveredFrames: number;
}

/** The rows that are not the member's own, or not about the frame type, are left out, not refused. */
export function computePublicationWorkloadExcludedFigures(
    results: PublicationWorkloadExcludedResults
): PublicationWorkloadExcludedFigures {
    const diagnostics = results.eventRows.flatMap((row) => decodeOwnFrameDiagnostic(row, results.agentId));
    const received = toMessageIds(
        diagnostics.filter(({ kind, verdict }) => kind === 'admission-outcome' && verdict === 'committed')
    );
    const delivered = toMessageIds(diagnostics.filter(({ kind, verdict }) =>
        kind === 'dispatch-decision' &&
        PUBLICATION_WORKLOAD_APPLICATION_DISPOSITIONS.some((disposition) => disposition === verdict)
    ));
    return {
        agentId: results.agentId,
        role: results.role,
        recordedCopies: resolvePublicationWorkloadArrivalRows(results.eventRows, results.agentId).length,
        receivedFrames: received.size,
        deliveredFrames: delivered.size,
        undeliveredFrames: [...received].filter((msgId) => !delivered.has(msgId)).length
    };
}

/** One ALM inbound diagnostic about a frame: an admission's outcome or a dispatch's disposition. */
interface FrameDiagnostic {
    readonly kind: string;
    readonly msgId: string;
    /** The admission's `outcome`, or the dispatch decision's `disposition`. */
    readonly verdict: string | undefined;
}

/** One of the agent's own ALM inbound diagnostics about the frame type that names its message. */
function decodeOwnFrameDiagnostic(row: ApiJsonValue, agentId: string): readonly FrameDiagnostic[] {
    const record = decodeRecord(row);
    const value = decodeRecord(record.value);
    const data = decodeRecord(decodeRecord(value.payload).data);
    const kind = decodeNonBlankText(data.kind);
    const msgId = decodeNonBlankText(data.msgId);
    return record.agentId === agentId && value.topic === ALM_INBOUND_DIAGNOSTICS_TOPIC &&
            data.typeId === PUBLICATION_WORKLOAD_FRAME_TYPE_ID && kind !== undefined && msgId !== undefined
        ? [{ kind, msgId, verdict: decodeNonBlankText(data.outcome) ?? decodeNonBlankText(data.disposition) }]
        : [];
}

function toMessageIds(diagnostics: readonly FrameDiagnostic[]): ReadonlySet<string> {
    return new Set(diagnostics.map(({ msgId }) => msgId));
}
