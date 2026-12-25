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

const NO_EDGES: PublicationWorkloadLayoutEdges = new Map();

/** One frame as its room's pages logged it, every time on the point's clock. */
export interface PublicationWorkloadFrameTrace {
    readonly publisherAgentId: string;
    /** `undefined` for a send that returned none: no refusal can be matched to it. */
    readonly msgId: string | undefined;
    readonly sentAtEpochMs: number;
    /** The publisher's later sends: a page that refused the frame for one of them skipped an older update. */
    readonly newerMsgIds: ReadonlySet<string>;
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
 * The missing deliveries of a frame that latest-wins explains, each with the agent that refused the frame for a newer
 * one of the same publisher. A subscriber is one of them if its own page refused its first copy so. One whose page logged
 * nothing of it is one if an agent above it on its path from the publisher refused it, over an edge the refusing page
 * would have forwarded over, no other agent had the frame and an edge to it, and none with an edge to it may have had the
 * frame unlogged. Whatever the logs do not prove is left
 * out, and so is a loss.
 */
export function computePublicationWorkloadOvertakenDeliveries(
    frame: PublicationWorkloadFrameTrace,
    evidence: PublicationWorkloadRoutingEvidence
): ReadonlyMap<string, string> {
    const admissions = frame.msgId === undefined ? [] : evidence.admissionsByMsgId.get(frame.msgId) ?? [];
    const refusals = resolveRefusals(frame, admissions);
    const own = new Map(
        frame.missingAgentIds.filter((agentId) => refusals.some((refusal) => refusal.agentId === agentId))
            .map((agentId) => [agentId, agentId])
    );
    const layouts = resolveWindowLayouts(frame, evidence);
    if (refusals.length === 0 || layouts === undefined || !cameByRtcAlone(frame, admissions, evidence)) {
        return own;
    }
    return new Map([...own, ...computeBelowRefusals({ frame, evidence, layouts, admissions, refusals })]);
}

/**
 * Each page's refusal of the first copy it got, where that was for a newer frame. A copy it held back until it knew the
 * room's version is passed over: the page takes that frame again later (D1313). A page that refused an earlier copy for
 * any other reason lost the frame there, and one that has it, by its copy or by its admission, skipped nothing.
 */
function resolveRefusals(
    frame: PublicationWorkloadFrameTrace,
    admissions: readonly PublicationWorkloadAdmission[]
): readonly PublicationWorkloadAdmission[] {
    return [...Map.groupBy(admissions, ({ agentId }) => agentId)].flatMap(([agentId, rows]) => {
        const first = rows.find(({ awaitedRoomVersion }) => !awaitedRoomVersion);
        const isSkip = first?.supersededByMsgId !== undefined && frame.newerMsgIds.has(first.supersededByMsgId) &&
            !frame.arrivals.has(agentId) && resolveCommitted(rows).length === 0;
        return isSkip ? [first] : [];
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

interface RefusedFrame {
    readonly frame: PublicationWorkloadFrameTrace;
    readonly evidence: PublicationWorkloadRoutingEvidence;
    /** Every layout in force at any page while the frame could pass. */
    readonly layouts: readonly PublicationWorkloadLayoutEdges[];
    /** Every page's admissions of the frame, the refusals among them. */
    readonly admissions: readonly PublicationWorkloadAdmission[];
    readonly refusals: readonly PublicationWorkloadAdmission[];
}

/**
 * A subscriber stands below a refusal until something else could have brought it the frame: an agent that held it, or
 * one that missed it unexplained, whose own loss would then be the cause. Taking one out can unexplain those below it.
 */
function computeBelowRefusals(input: RefusedFrame): ReadonlyMap<string, string> {
    const { frame, layouts, admissions, refusals } = input;
    const refusingAgentIds = new Set(refusals.map(({ agentId }) => agentId));
    const suppliers = new Map(frame.missingAgentIds.map((agentId) => [
        agentId,
        new Set(layouts.flatMap((edges) => resolveSuppliers(edges, frame.publisherAgentId, agentId)))
    ]));
    const candidates = frame.missingAgentIds.filter((agentId) =>
        !admissions.some((admission) => admission.agentId === agentId) && !hasHolderNeighbor(agentId, input) &&
        !hasSilentNeighbor(agentId, input)
    );
    let below = resolveReached(candidates, input);
    for (;;) {
        const kept = [...below.keys()].filter((agentId) =>
            [...suppliers.get(agentId) ?? []].every((supplier) =>
                supplier === frame.publisherAgentId || frame.arrivals.has(supplier) || refusingAgentIds.has(supplier) ||
                below.has(supplier)
            )
        );
        if (kept.length === below.size) {
            return below;
        }
        below = resolveReached(kept, input);
    }
}

/** The candidates each refusal cut off, one edge after another down from the refusing page. */
function resolveReached(candidates: readonly string[], input: RefusedFrame): ReadonlyMap<string, string> {
    const reached = new Map<string, string>();
    for (const refusal of input.refusals) {
        const pending = [refusal.agentId];
        for (let above = pending.pop(); above !== undefined; above = pending.pop()) {
            const parent = above;
            const forwarding = resolveForwardingLayouts(parent, refusal.atEpochMs, input);
            const cutOff = candidates.filter((agentId) =>
                !reached.has(agentId) && forwarding.length > 0 &&
                forwarding.every((edges) =>
                    resolveParents(edges, input.frame.publisherAgentId, agentId).includes(parent)
                )
            );
            cutOff.forEach((agentId) => reached.set(agentId, refusal.agentId));
            pending.push(...cutOff);
        }
    }
    return reached;
}

/**
 * The layouts a page would have handed the frame on over, had it taken it at `atEpochMs`: the accepted one, and each it
 * accepted before the hand-on. The layout it replaced is none: how long a page forwards over that is not on record, so
 * an edge it alone has proves nothing.
 */
function resolveForwardingLayouts(
    agentId: string,
    atEpochMs: number,
    { frame, evidence }: RefusedFrame
): readonly PublicationWorkloadLayoutEdges[] {
    const accepted = evidence.acceptedLayouts.get(agentId) ?? [];
    return accepted.filter(({ acceptedAtEpochMs }, index) =>
        acceptedAtEpochMs <= atEpochMs + frame.handOnWithinMs &&
        atEpochMs < (accepted[index + 1]?.acceptedAtEpochMs ?? Infinity)
    ).map(({ neighborsByAgentId }) => neighborsByAgentId ?? NO_EDGES);
}

/** Whether an agent that held the frame had an edge to `agentId` in force while it could hand it on: it owed it a copy. */
function hasHolderNeighbor(agentId: string, { frame, evidence, admissions }: RefusedFrame): boolean {
    const holders = [
        { holder: frame.publisherAgentId, atEpochMs: frame.sentAtEpochMs },
        ...[...frame.arrivals].map(([holder, { atEpochMs }]) => ({ holder, atEpochMs })),
        ...resolveCommitted(admissions).map((admission) => ({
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
function hasSilentNeighbor(agentId: string, { frame, evidence, layouts }: RefusedFrame): boolean {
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
    return resolveSuppliers(edges, publisherAgentId, agentId)
        .filter((supplier) => steps.get(supplier) !== steps.get(agentId));
}

/**
 * The agents with an edge to `agentId` that a frame reaches no later than it: in a mesh one as far from the publisher
 * can bring it a copy too. None where the layout does not reach `agentId`.
 */
function resolveSuppliers(
    edges: PublicationWorkloadLayoutEdges,
    publisherAgentId: string,
    agentId: string
): readonly string[] {
    const steps = computeStepsFrom(edges, publisherAgentId);
    const own = steps.get(agentId);
    return own === undefined
        ? []
        : [...steps].filter(([hop, count]) => count <= own && edges.get(hop)?.has(agentId) === true).map(([hop]) =>
            hop
        );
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
