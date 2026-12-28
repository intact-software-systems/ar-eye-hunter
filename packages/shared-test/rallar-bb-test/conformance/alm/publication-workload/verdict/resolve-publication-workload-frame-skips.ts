import type { PublicationWorkloadAdmission } from './decode-publication-workload-admissions.ts';
import type { PublicationWorkloadRoutingEvidence } from './decode-publication-workload-routing-evidence.ts';

/**
 * How long a page may have had a frame before it took a newer one in, and still have dropped it for that one. In 17 hosted
 * runs a page showed a frame 18 ms after it took it in at most, so one it had for longer counts as lost.
 */
const DROPPED_WITHIN_MS = 20;

/** One frame as its room's pages logged it, every time on the point's clock. */
export interface PublicationWorkloadFrameTrace {
    readonly publisherAgentId: string;
    /** `undefined` for a send that returned none: no refusal can be matched to it. */
    readonly msgId: string | undefined;
    readonly sentAtEpochMs: number;
    /** The publisher's later sends: a page that refused the frame for one of them skipped an older update. */
    readonly newerMsgIds: ReadonlySet<string>;
    /** Which of them each agent's page handed to its application. */
    readonly newerArrivedMsgIds: ReadonlyMap<string, ReadonlySet<string>>;
    /** How long after it had the frame an agent, the publisher too, may still hand it on. */
    readonly handOnWithinMs: number;
    /** After which no page forwards it. */
    readonly expiresAtEpochMs: number;
    /** When each agent's page first logged its copy. */
    readonly arrivals: ReadonlyMap<string, PublicationWorkloadFrameArrival>;
    /** The stable subscribers that were owed the frame and logged no copy. */
    readonly missingAgentIds: readonly string[];
}

export interface PublicationWorkloadFrameArrival {
    readonly atEpochMs: number;
    readonly carrier: 'rtc' | 'ws';
}

/** A page that skipped the frame for a newer one of its publisher, and so did not pass it on. */
export interface PublicationWorkloadFrameSkip {
    readonly agentId: string;
    readonly atEpochMs: number;
    /**
     * The newer frames that overtook one the page had taken in; `undefined` for a refusal, whose own row proves it. An
     * agent below such a page is explained only by one of them that reached it.
     */
    readonly overtakingMsgIds: readonly string[] | undefined;
}

/**
 * Each page's refusal of the first copy it got, where that was for a newer frame. A copy it held back until it knew the
 * room's version is passed over: the page takes that frame again later (D1313). A page that refused an earlier copy for
 * any other reason lost the frame there, and one that has it, by its copy or by its admission, skipped nothing.
 */
export function resolvePublicationWorkloadFrameRefusals(
    frame: PublicationWorkloadFrameTrace,
    admissions: readonly PublicationWorkloadAdmission[]
): readonly PublicationWorkloadFrameSkip[] {
    return [...Map.groupBy(admissions, ({ agentId }) => agentId)].flatMap(([agentId, rows]) => {
        const first = rows.find(({ awaitedRoomVersion }) => !awaitedRoomVersion);
        const isSkip = first?.supersededByMsgId !== undefined && frame.newerMsgIds.has(first.supersededByMsgId) &&
            !frame.arrivals.has(agentId) && resolvePublicationWorkloadCommittedAdmissions(rows).length === 0;
        return isSkip ? [{ agentId, atEpochMs: first.atEpochMs, overtakingMsgIds: undefined }] : [];
    });
}

/**
 * Each page that took the frame in once and dropped it before its application had it, because it took a newer one in
 * meanwhile (D1418). A newer frame comes after every frame, so a later one proves nothing: it must have waited at the
 * page already when this one was taken in, have been taken in right after it, and have reached the application itself.
 */
export function resolvePublicationWorkloadFrameDrops(
    frame: PublicationWorkloadFrameTrace,
    admissions: readonly PublicationWorkloadAdmission[],
    { admissionsByMsgId, admissionLoggingAgentIds }: PublicationWorkloadRoutingEvidence
): readonly PublicationWorkloadFrameSkip[] {
    return [...Map.groupBy(admissions, ({ agentId }) => agentId)].flatMap(([agentId, rows]) => {
        const [takenIn, ...others] = rows.filter(({ awaitedRoomVersion }) => !awaitedRoomVersion);
        if (
            takenIn?.outcome !== 'committed' || others.length > 0 || frame.arrivals.has(agentId) ||
            !admissionLoggingAgentIds.has(agentId)
        ) {
            return [];
        }
        const overtakingMsgIds = [...frame.newerMsgIds].filter((msgId) => {
            const newer = (admissionsByMsgId.get(msgId) ?? []).filter((row) => row.agentId === agentId);
            return newer.some(({ pageOrder, awaitedRoomVersion }) =>
                awaitedRoomVersion && pageOrder < takenIn.pageOrder
            ) &&
                resolvePublicationWorkloadCommittedAdmissions(newer).some(({ pageOrder, atEpochMs }) =>
                    pageOrder > takenIn.pageOrder && atEpochMs >= takenIn.atEpochMs &&
                    atEpochMs <= takenIn.atEpochMs + DROPPED_WITHIN_MS
                ) &&
                frame.newerArrivedMsgIds.get(agentId)?.has(msgId) === true;
        });
        return overtakingMsgIds.length === 0 ? [] : [{ agentId, atEpochMs: takenIn.atEpochMs, overtakingMsgIds }];
    });
}

export function resolvePublicationWorkloadCommittedAdmissions(
    admissions: readonly PublicationWorkloadAdmission[]
): readonly PublicationWorkloadAdmission[] {
    return admissions.filter(({ outcome }) => outcome === 'committed');
}
