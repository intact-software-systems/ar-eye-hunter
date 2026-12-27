import type { RallarBlackBoxTestRecord } from '../../../../rallar-black-box-test-contracts.ts';
import { decodeNonBlankText } from '../../../../runtime/decode-runtime-result-values.ts';

/** How the product words its refusal of a frame older than one the page holds: a row carries no code for it. */
const SUPERSEDED_REASON_PREFIX = 'Message superseded by ';
const ROOM_VERSION_AWAITED_REASON = 'not-yet-in-sync: Awaiting the required room snapshot version';

export interface PublicationWorkloadAdmission {
    readonly agentId: string;
    /** Of two rows of one page, the one it logged first has the lower one. Rows of two pages do not compare. */
    readonly pageOrder: number;
    /** `undefined` where the row names none. */
    readonly carrier: string | undefined;
    /** The agent whose page sent this copy; `undefined` where the row names none that the run knows. */
    readonly fromAgentId: string | undefined;
    readonly atEpochMs: number;
    readonly outcome: string | undefined;
    /** The message a page refused this one for, as the refusal words it; `undefined` for a row that is no such refusal. */
    readonly supersededByMsgId: string | undefined;
    /** The page held the frame back until it knows the room's version, and takes a copy again later. */
    readonly awaitedRoomVersion: boolean;
}

interface AdmissionRow {
    readonly agentId: string;
    readonly atEpochMs: number;
    readonly detail: RallarBlackBoxTestRecord;
}

/** `rows` are the admissions of a room, each page's in the order it logged them. */
export function decodePublicationWorkloadAdmissionsByMsgId(
    rows: readonly AdmissionRow[],
    agentIdBySessionId: ReadonlyMap<string, string>
): ReadonlyMap<string, readonly PublicationWorkloadAdmission[]> {
    const admissionsByMsgId = new Map<string, PublicationWorkloadAdmission[]>();
    for (const [pageOrder, { agentId, atEpochMs, detail }] of rows.entries()) {
        const msgId = decodeNonBlankText(detail.msgId);
        const fromPeerId = decodeNonBlankText(detail.fromPeerId);
        if (msgId !== undefined) {
            const admissions = admissionsByMsgId.get(msgId) ?? [];
            admissions.push({
                agentId,
                pageOrder,
                atEpochMs,
                carrier: decodeNonBlankText(detail.carrier),
                fromAgentId: fromPeerId === undefined ? undefined : agentIdBySessionId.get(fromPeerId),
                outcome: decodeNonBlankText(detail.outcome),
                supersededByMsgId: decodeSupersededByMsgId(detail),
                awaitedRoomVersion: detail.outcome === 'rejected' && detail.reason === ROOM_VERSION_AWAITED_REASON
            });
            admissionsByMsgId.set(msgId, admissions);
        }
    }
    return admissionsByMsgId;
}

function decodeSupersededByMsgId({ outcome, reason }: RallarBlackBoxTestRecord): string | undefined {
    return outcome === 'rejected' && typeof reason === 'string' && reason.startsWith(SUPERSEDED_REASON_PREFIX)
        ? decodeNonBlankText(reason.slice(SUPERSEDED_REASON_PREFIX.length))
        : undefined;
}
