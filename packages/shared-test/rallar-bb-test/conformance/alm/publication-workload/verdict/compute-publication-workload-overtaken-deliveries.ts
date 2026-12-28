import { MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS } from '@shared/api/api-config.ts';
import { computeReplacedLayoutForwardingMs } from '@shared/multicast/room-authority/resolve-rtc-room-routing-edges.ts';

import type { PublicationWorkloadAdmission } from './decode-publication-workload-admissions.ts';
import type {
    PublicationWorkloadAcceptedLayout,
    PublicationWorkloadLayoutEdges,
    PublicationWorkloadRoutingEvidence
} from './decode-publication-workload-routing-evidence.ts';
import {
    resolvePublicationWorkloadCommittedAdmissions,
    resolvePublicationWorkloadFrameDrops,
    resolvePublicationWorkloadFrameRefusals,
    type PublicationWorkloadFrameSkip,
    type PublicationWorkloadFrameTrace
} from './resolve-publication-workload-frame-skips.ts';
import {
    resolvePublicationWorkloadParents,
    resolvePublicationWorkloadSuppliersAnyWay,
    resolvePublicationWorkloadSuppliersInLayout
} from './resolve-publication-workload-suppliers.ts';

/**
 * How long a page forwards over the layout it replaced. The API states its own overlap, which no run records, so this
 * is the longest it may state, and its default.
 */
const REPLACED_LAYOUT_FORWARDING_MS = computeReplacedLayoutForwardingMs(MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS);

const NO_EDGES: PublicationWorkloadLayoutEdges = new Map();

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
    const refusals = resolvePublicationWorkloadFrameRefusals(frame, admissions);
    const drops = resolvePublicationWorkloadFrameDrops(frame, admissions, evidence);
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
        resolveSuppliers: resolvePublicationWorkloadSuppliersInLayout
    };
    const withheld = drops.filter((drop) => !mayHavePassedOn(drop, refused));
    const dropped = {
        ...refused,
        skips: [...refusals, ...withheld],
        resolveSuppliers: resolvePublicationWorkloadSuppliersAnyWay
    };
    // What the refusals alone explain needs no dropped frame, and none of the stricter proof of one.
    return new Map([
        ...own,
        ...(withheld.length === 0 ? [] : computeBelowSkips(dropped)),
        ...computeBelowSkips(refused)
    ]);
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
function mayHavePassedOn({ agentId }: PublicationWorkloadFrameSkip, input: SkippedFrame): boolean {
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
    readonly skips: readonly PublicationWorkloadFrameSkip[];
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
                    resolvePublicationWorkloadParents(edges, input.frame.publisherAgentId, agentId).includes(parent)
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
    { overtakingMsgIds }: PublicationWorkloadFrameSkip,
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
        ...resolvePublicationWorkloadCommittedAdmissions(admissions).filter((admission) =>
            !skips.some((skip) => skip.agentId === admission.agentId)
        )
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
