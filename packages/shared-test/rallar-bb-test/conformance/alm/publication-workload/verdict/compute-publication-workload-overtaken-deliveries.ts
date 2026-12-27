import { MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS } from '@shared/api/api-config.ts';
import { computeReplacedLayoutForwardingMs } from '@shared/multicast/room-authority/resolve-rtc-room-routing-edges.ts';

import type {
    PublicationWorkloadAcceptedLayout,
    PublicationWorkloadAdmission,
    PublicationWorkloadLayoutEdges,
    PublicationWorkloadRoutingEvidence
} from './decode-publication-workload-routing-evidence.ts';

/**
 * How long a page forwards over the layout it replaced. The API states its own overlap, which no run records, so this
 * is the longest it may state, and its default.
 */
const REPLACED_LAYOUT_FORWARDING_MS = computeReplacedLayoutForwardingMs(MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS);

/**
 * How long a page may have had a frame before it took a newer one in, and still have dropped it for that one. In 17 hosted
 * runs a page showed a frame 18 ms after it took it in at most, so one it had for longer counts as lost.
 */
const DROPPED_WITHIN_MS = 20;

const NO_EDGES: PublicationWorkloadLayoutEdges = new Map();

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

/**
 * The missing deliveries of a frame that latest-wins explains, each with the agent that skipped the frame for a newer
 * one of the same publisher. A subscriber is one of them if its own page refused its first copy so, or took the frame in
 * and dropped it so. One whose page logged nothing of it is one if an agent above it on its path from the publisher
 * skipped it, over an edge the skipping page would have forwarded over, no other agent had the frame and an edge to it,
 * and none with an edge to it may have had the frame unlogged. Whatever the logs do not prove is left out, and so is a
 * loss.
 */
export function computePublicationWorkloadOvertakenDeliveries(
    frame: PublicationWorkloadFrameTrace,
    evidence: PublicationWorkloadRoutingEvidence
): ReadonlyMap<string, string> {
    const admissions = frame.msgId === undefined ? [] : evidence.admissionsByMsgId.get(frame.msgId) ?? [];
    const refusals = resolveRefusals(frame, admissions);
    const drops = resolveDrops(frame, admissions, evidence);
    const skips = [...refusals, ...drops];
    const own = new Map(
        frame.missingAgentIds.filter((agentId) => skips.some((skip) => skip.agentId === agentId))
            .map((agentId) => [agentId, agentId])
    );
    const layouts = resolveWindowLayouts(frame, evidence);
    if (skips.length === 0 || layouts === undefined || !cameByRtcAlone(frame, admissions, evidence)) {
        return own;
    }
    const refused = {
        frame,
        evidence,
        layouts,
        admissions,
        skips: refusals,
        resolveSuppliers: resolveSuppliersInLayout
    };
    const withheld = drops.filter((drop) => !mayHavePassedOn(drop, refused));
    const dropped = { ...refused, skips: [...refusals, ...withheld], resolveSuppliers: resolveSuppliersAnyWay };
    // What the refusals alone explain needs no dropped frame, and none of the stricter proof of one.
    return new Map([
        ...own,
        ...(withheld.length === 0 ? [] : computeBelowSkips(dropped)),
        ...computeBelowSkips(refused)
    ]);
}

/** A page that skipped the frame for a newer one of its publisher, and so did not pass it on. */
interface FrameSkip {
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
function resolveRefusals(
    frame: PublicationWorkloadFrameTrace,
    admissions: readonly PublicationWorkloadAdmission[]
): readonly FrameSkip[] {
    return [...Map.groupBy(admissions, ({ agentId }) => agentId)].flatMap(([agentId, rows]) => {
        const first = rows.find(({ awaitedRoomVersion }) => !awaitedRoomVersion);
        const isSkip = first?.supersededByMsgId !== undefined && frame.newerMsgIds.has(first.supersededByMsgId) &&
            !frame.arrivals.has(agentId) && resolveCommitted(rows).length === 0;
        return isSkip ? [{ agentId, atEpochMs: first.atEpochMs, overtakingMsgIds: undefined }] : [];
    });
}

/**
 * Each page that took the frame in once and dropped it before its application had it, because it took a newer one in
 * meanwhile (D1418). A newer frame comes after every frame, so a later one proves nothing: it must have waited at the
 * page already when this one was taken in, have been taken in right after it, and have reached the application itself.
 */
function resolveDrops(
    frame: PublicationWorkloadFrameTrace,
    admissions: readonly PublicationWorkloadAdmission[],
    { admissionsByMsgId, admissionLoggingAgentIds }: PublicationWorkloadRoutingEvidence
): readonly FrameSkip[] {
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
                resolveCommitted(newer).some(({ pageOrder, atEpochMs }) =>
                    pageOrder > takenIn.pageOrder && atEpochMs >= takenIn.atEpochMs &&
                    atEpochMs <= takenIn.atEpochMs + DROPPED_WITHIN_MS
                ) &&
                frame.newerArrivedMsgIds.get(agentId)?.has(msgId) === true;
        });
        return overtakingMsgIds.length === 0 ? [] : [{ agentId, atEpochMs: takenIn.atEpochMs, overtakingMsgIds }];
    });
}

function resolveCommitted(
    admissions: readonly PublicationWorkloadAdmission[]
): readonly PublicationWorkloadAdmission[] {
    return admissions.filter(({ outcome }) => outcome === 'committed');
}

/**
 * The server brings a frame to every page itself, so a copy from it leaves no path to follow. A page's arrivals name the
 * carrier of its first copy alone; its admissions name every copy's, and a page that logs none cannot show it had none.
 */
function cameByRtcAlone(
    { arrivals, missingAgentIds }: PublicationWorkloadFrameTrace,
    admissions: readonly PublicationWorkloadAdmission[],
    { admissionLoggingAgentIds }: PublicationWorkloadRoutingEvidence
): boolean {
    return [...arrivals.keys(), ...missingAgentIds].every((agentId) => admissionLoggingAgentIds.has(agentId)) &&
        [...arrivals.values(), ...admissions].every(({ carrier }) => carrier === 'rtc');
}

/**
 * Whether the page that dropped the frame may have passed it on first, so that whoever missed it below lost it on the way:
 * another page's row names it as the sender or names none, or it has an edge to a page that would not have logged a copy.
 */
function mayHavePassedOn({ agentId }: FrameSkip, input: SkippedFrame): boolean {
    return hasSilentNeighbor(agentId, input) ||
        input.admissions.some((admission) =>
            admission.agentId !== agentId && (admission.fromAgentId ?? agentId) === agentId
        );
}

interface SkippedFrame {
    readonly frame: PublicationWorkloadFrameTrace;
    readonly evidence: PublicationWorkloadRoutingEvidence;
    /** Every layout in force at any page while the frame could pass. */
    readonly layouts: readonly PublicationWorkloadLayoutEdges[];
    /** Every page's admissions of the frame, those of the skipping pages among them. */
    readonly admissions: readonly PublicationWorkloadAdmission[];
    readonly skips: readonly FrameSkip[];
    /** The agents that could have brought an agent the frame, over any of these layouts. */
    readonly resolveSuppliers: (
        layouts: readonly PublicationWorkloadLayoutEdges[],
        publisherAgentId: string,
        agentId: string
    ) => readonly string[];
}

/**
 * A subscriber stands below a skip until something else could have brought it the frame: an agent that held it, or
 * one that missed it unexplained, whose own loss would then be the cause. Taking one out can unexplain those below it.
 */
function computeBelowSkips(input: SkippedFrame): ReadonlyMap<string, string> {
    const { frame, layouts, admissions, skips } = input;
    const skippingAgentIds = new Set(skips.map(({ agentId }) => agentId));
    const suppliers = new Map(frame.missingAgentIds.map((agentId) => [
        agentId,
        input.resolveSuppliers(layouts, frame.publisherAgentId, agentId)
    ]));
    const candidates = frame.missingAgentIds.filter((agentId) =>
        !admissions.some((admission) => admission.agentId === agentId) && !hasHolderNeighbor(agentId, input) &&
        !hasSilentNeighbor(agentId, input) &&
        skips.every((skip) =>
            hasOvertakingFrame(agentId, skip, frame) ||
            !layouts.some((edges) => edges.get(skip.agentId)?.has(agentId) === true)
        )
    );
    let below = resolveReached(candidates, input);
    for (;;) {
        const kept = [...below.keys()].filter((agentId) =>
            (suppliers.get(agentId) ?? []).every((supplier) =>
                supplier === frame.publisherAgentId || frame.arrivals.has(supplier) || skippingAgentIds.has(supplier) ||
                below.has(supplier)
            )
        );
        if (kept.length === below.size) {
            return below;
        }
        below = resolveReached(kept, input);
    }
}

/** The candidates each skip cut off, one edge after another down from the skipping page. */
function resolveReached(candidates: readonly string[], input: SkippedFrame): ReadonlyMap<string, string> {
    const reached = new Map<string, string>();
    for (const skip of input.skips) {
        const pending = [skip.agentId];
        for (let above = pending.pop(); above !== undefined; above = pending.pop()) {
            const parent = above;
            const forwarding = resolveForwardingLayouts(parent, skip.atEpochMs, input);
            const cutOff = candidates.filter((agentId) =>
                !reached.has(agentId) && forwarding.length > 0 && hasOvertakingFrame(agentId, skip, input.frame) &&
                forwarding.every((edges) =>
                    resolveParents(edges, input.frame.publisherAgentId, agentId).includes(parent)
                )
            );
            cutOff.forEach((agentId) => reached.set(agentId, skip.agentId));
            pending.push(...cutOff);
        }
    }
    return reached;
}

function hasOvertakingFrame(
    agentId: string,
    { overtakingMsgIds }: FrameSkip,
    { newerArrivedMsgIds }: PublicationWorkloadFrameTrace
): boolean {
    return overtakingMsgIds === undefined ||
        overtakingMsgIds.some((msgId) => newerArrivedMsgIds.get(agentId)?.has(msgId) === true);
}

/**
 * The layouts a page would have handed the frame on over, had it taken it at `atEpochMs`: the accepted one, and each it
 * accepted before the hand-on. The layout it replaced is none: how long a page forwards over that is not on record, so
 * an edge it alone has proves nothing.
 */
function resolveForwardingLayouts(
    agentId: string,
    atEpochMs: number,
    { frame, evidence }: SkippedFrame
): readonly PublicationWorkloadLayoutEdges[] {
    const accepted = evidence.acceptedLayouts.get(agentId) ?? [];
    return accepted.filter(({ acceptedAtEpochMs }, index) =>
        acceptedAtEpochMs <= atEpochMs + frame.handOnWithinMs &&
        atEpochMs < (accepted[index + 1]?.acceptedAtEpochMs ?? Infinity)
    ).map(({ neighborsByAgentId }) => neighborsByAgentId ?? NO_EDGES);
}

/** Whether an agent that held the frame had an edge to `agentId` in force while it could hand it on: it owed it a copy. */
function hasHolderNeighbor(agentId: string, { frame, evidence, admissions, skips }: SkippedFrame): boolean {
    const holders = [
        { holder: frame.publisherAgentId, atEpochMs: frame.sentAtEpochMs },
        ...[...frame.arrivals].map(([holder, { atEpochMs }]) => ({ holder, atEpochMs })),
        ...resolveCommitted(admissions).filter((admission) => !skips.some((skip) => skip.agentId === admission.agentId))
            .map((admission) => ({
                holder: admission.agentId,
                atEpochMs: admission.atEpochMs
            }))
    ];
    return holders.some(({ holder, atEpochMs }) =>
        resolveLayoutsInForce(evidence, holder, { atEpochMs, untilEpochMs: atEpochMs + frame.handOnWithinMs })
            .some((edges) => edges.get(holder)?.has(agentId) === true)
    );
}

/**
 * Whether a layout in force gives `agentId` an edge from an agent whose page is not known to log its admissions: it could
 * have had the frame, from any side, and lost it on that edge, and no log would show it.
 */
function hasSilentNeighbor(agentId: string, { frame, evidence, layouts }: SkippedFrame): boolean {
    return layouts.some((edges) =>
        [...edges].some(([neighbor, hops]) =>
            hops.has(agentId) && neighbor !== frame.publisherAgentId && !evidence.admissionLoggingAgentIds.has(neighbor)
        )
    );
}

interface EvidenceSpan {
    readonly atEpochMs: number;
    readonly untilEpochMs: number;
}

/**
 * The layouts a page routes over in the span: the last it accepted, and the one before that while it forwards over it. A
 * removed one counts until the next: when a page stops forwarding over it is not on record.
 */
function resolveLayoutsInForce(
    evidence: PublicationWorkloadRoutingEvidence,
    agentId: string,
    { atEpochMs, untilEpochMs }: EvidenceSpan
): readonly PublicationWorkloadLayoutEdges[] {
    return resolveAcceptedInForce(evidence.acceptedLayouts.get(agentId) ?? [], atEpochMs, untilEpochMs)
        .flatMap(({ neighborsByAgentId }) => neighborsByAgentId === undefined ? [] : [neighborsByAgentId]);
}

function resolveAcceptedInForce(
    accepted: readonly PublicationWorkloadAcceptedLayout[],
    atEpochMs: number,
    untilEpochMs: number
): readonly PublicationWorkloadAcceptedLayout[] {
    return accepted.filter(({ acceptedAtEpochMs }, index) => {
        const replacedAtEpochMs = accepted[index + 1]?.acceptedAtEpochMs ?? Infinity;
        const nextReplacedAtEpochMs = accepted[index + 2]?.acceptedAtEpochMs ?? Infinity;
        return acceptedAtEpochMs <= untilEpochMs &&
            atEpochMs < Math.min(replacedAtEpochMs + REPLACED_LAYOUT_FORWARDING_MS, nextReplacedAtEpochMs);
    });
}

/**
 * Every layout in force at an agent of the room, from the frame's send to its expiry; `undefined` where the logs leave
 * one out: a page with no accepted layout at some moment of it, or a layout whose edges no page logged. An agent the
 * frame is not owed to, a second publisher or a churner, can relay it too, over a layout no other page is on.
 */
function resolveWindowLayouts(
    frame: PublicationWorkloadFrameTrace,
    { acceptedLayouts }: PublicationWorkloadRoutingEvidence
): readonly PublicationWorkloadLayoutEdges[] | undefined {
    const inForce = [...acceptedLayouts.values()].map((accepted) => ({
        unbroken: hasLayoutThroughout(accepted, frame),
        layouts: resolveAcceptedInForce(accepted, frame.sentAtEpochMs, frame.expiresAtEpochMs)
            .map(({ neighborsByAgentId }) => neighborsByAgentId)
    }));
    const edges = inForce.flatMap(({ layouts }) => layouts).filter((layout) => layout !== undefined);
    return inForce.every(({ unbroken, layouts }) => unbroken && layouts.every((layout) => layout !== undefined))
        ? [...new Set(edges)]
        : undefined;
}

/** A page has no accepted layout before its first, nor from one's removal until it accepts the next. */
function hasLayoutThroughout(
    accepted: readonly PublicationWorkloadAcceptedLayout[],
    { sentAtEpochMs, expiresAtEpochMs }: PublicationWorkloadFrameTrace
): boolean {
    return accepted.some(({ acceptedAtEpochMs }) => acceptedAtEpochMs <= sentAtEpochMs) &&
        accepted.every(({ removedAtEpochMs = Infinity }, index) =>
            removedAtEpochMs > expiresAtEpochMs ||
            (accepted[index + 1]?.acceptedAtEpochMs ?? Infinity) <= sentAtEpochMs
        );
}

/** The agents one step nearer the publisher that have an edge to `agentId`: those it stands below. */
function resolveParents(
    edges: PublicationWorkloadLayoutEdges,
    publisherAgentId: string,
    agentId: string
): readonly string[] {
    const steps = computeStepsFrom(edges, publisherAgentId);
    return resolveSuppliersInLayout([edges], publisherAgentId, agentId)
        .filter((supplier) => steps.get(supplier) !== steps.get(agentId));
}

/**
 * The agents with an edge to `agentId` that a frame reaches no later than it in the same layout: in a mesh one as far
 * from the publisher can bring it a copy too. None where a layout does not reach `agentId`.
 */
function resolveSuppliersInLayout(
    layouts: readonly PublicationWorkloadLayoutEdges[],
    publisherAgentId: string,
    agentId: string
): readonly string[] {
    return layouts.flatMap((edges) => {
        const steps = computeStepsFrom(edges, publisherAgentId);
        const own = steps.get(agentId) ?? -1;
        return [...steps].flatMap(([hop, count]) => count <= own && edges.get(hop)?.has(agentId) === true ? [hop] : []);
    });
}

/** How many edges lie between the publisher and each agent the layout reaches. */
function computeStepsFrom(
    edges: PublicationWorkloadLayoutEdges,
    publisherAgentId: string
): ReadonlyMap<string, number> {
    const steps = new Map([[publisherAgentId, 0]]);
    // A Map's iteration takes in what is added to it on the way, so this walks breadth first.
    for (const [hop, count] of steps) {
        for (const next of edges.get(hop) ?? []) {
            if (!steps.has(next)) {
                steps.set(next, count + 1);
            }
        }
    }
    return steps;
}

/**
 * The agents with an edge to `agentId` that a frame reaches without passing it, over the edges of all the layouts
 * together: pages take a new layout in one after another, so a copy can go one edge over each.
 */
function resolveSuppliersAnyWay(
    layouts: readonly PublicationWorkloadLayoutEdges[],
    publisherAgentId: string,
    agentId: string
): readonly string[] {
    const reached = new Set([publisherAgentId]);
    for (const hop of reached) {
        layouts.flatMap((edges) => [...edges.get(hop) ?? []]).filter((next) => next !== agentId)
            .forEach((next) => reached.add(next));
    }
    return [...reached].filter((hop) => layouts.some((edges) => edges.get(hop)?.has(agentId) === true));
}
