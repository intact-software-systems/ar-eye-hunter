import { isSameGroupRef } from '../../../../shared/api/api-type-utils.ts';
import {
    isSameGroupLayoutIdentity,
    type GroupLayoutIdentity
} from '../../../../shared/api/group-lifecycle/group-layout-identity.ts';
import { computeSendLayouts } from '../mixed-rtc/qualification/compute-layout-agreement.ts';
import { computeClosingDelivery, type ClosingControl } from './compute-closing-delivery.ts';
import {
    computePostPromotionConvergence,
    type PostPromotionConvergence
} from './compute-post-promotion-convergence.ts';
import { decodeSendPair, type SendPair } from './decode-send-pair.ts';
import { readRtcLayoutPromotions, type RtcLayoutPromotion } from './read-rtc-layout-promotions.ts';
import type { AgentObservations, RtcTeardownReportInput } from './read-rtc-teardown-observations.ts';

interface EdgeChanges {
    readonly pairedAgents: number;
    readonly changedAgents: number;
    readonly addedDirectedEdges: number;
    readonly removedDirectedEdges: number;
}

export interface RtcLayoutReport extends LayoutWindow {
    readonly pairedSendAgents: number;
    readonly changedLayoutAgents: number;
    readonly desired: EdgeChanges;
    readonly sent: EdgeChanges;
    readonly openingReceiptAgents: number;
}

interface LayoutWindow {
    readonly closingControl: ClosingControl | null;
    readonly postPromotion: PostPromotionConvergence | null;
    readonly openingPromotion: RtcLayoutPromotion | null;
    readonly opening: GroupLayoutIdentity | null;
    readonly closing: GroupLayoutIdentity | null;
    readonly commonWindowMs: number | null;
    readonly longestPromotionFreeMs: number | null;
    readonly promotions: RtcLayoutPromotion[] | null;
}

/** Compare directed desired edges, independent of ready sockets and observed message delivery. */
export function computeRtcLayoutReport(
    agents: readonly AgentObservations[],
    input: RtcTeardownReportInput
): RtcLayoutReport {
    const pairs = agents.flatMap((agent) => decodeSendPair(agent) ?? []);
    const complete = pairs.length > 0 && pairs.length === input.expectedAgents && agents.length === pairs.length;
    return {
        pairedSendAgents: pairs.length,
        changedLayoutAgents:
            pairs.filter(({ opening, closing }) => !isSameGroupLayoutIdentity(opening.layout, closing.layout)).length,
        desired: computeEdgeChanges(pairs, 'desired'),
        sent: computeEdgeChanges(pairs, 'sent'),
        openingReceiptAgents: agents.filter((agent) => agent.openingReceipt).length,
        ...computeWindow(complete ? pairs : [], input.apiTimings)
    };
}

function computeEdgeChanges(pairs: SendPair[], field: 'desired' | 'sent'): EdgeChanges {
    let pairedAgents = 0;
    let changedAgents = 0;
    let addedDirectedEdges = 0;
    let removedDirectedEdges = 0;
    for (const pair of pairs) {
        const before = pair.opening[field];
        const after = pair.closing[field];
        if (!before || !after) {
            continue;
        }
        pairedAgents++;
        const added = [...after].filter((id) => !before.has(id)).length;
        const removed = [...before].filter((id) => !after.has(id)).length;
        addedDirectedEdges += added;
        removedDirectedEdges += removed;
        if (added || removed) {
            changedAgents++;
        }
    }
    return { pairedAgents, changedAgents, addedDirectedEdges, removedDirectedEdges };
}

// Local fleet only. Intersect all send windows so an early opener or late closer cannot widen the observation.
function computeWindow(pairs: SendPair[], apiTimings: Iterable<string>): LayoutWindow {
    const first = pairs[0];
    const missing = {
        closingControl: null,
        postPromotion: null,
        openingPromotion: null,
        opening: null,
        closing: null,
        commonWindowMs: null,
        longestPromotionFreeMs: null,
        promotions: null
    };
    if (!first || !pairs.every((pair) => isSameGroupRef(pair.opening.room, first.opening.room))) {
        return missing;
    }
    const start = Math.max(...pairs.map((pair) => pair.opening.at));
    const end = Math.min(...pairs.map((pair) => pair.closing.at));
    if (end <= start) {
        return missing;
    }
    const opening = agreedLayout(pairs, 'opening');
    const closing = agreedLayout(pairs, 'closing');
    const history = readRtcLayoutPromotions({ apiTimings, room: first.opening.room, start, end });
    const prior = history?.filter((event) => event.afterOpeningMs <= 0) ?? [];
    const origin = prior.at(-1);
    const matching = opening && prior.filter((event) => isSameGroupLayoutIdentity(event.layout, opening));
    const openingPromotion = matching?.length === 1 && matching[0] === origin ? origin : null;
    const promotions = history?.filter((event) => event.afterOpeningMs > 0) ?? null;
    const commonWindowMs = end - start;
    const last = promotions?.at(-1) ?? openingPromotion;
    const consistent = opening && closing && last && isSameGroupLayoutIdentity(last.layout, closing);
    const unique = last && history?.filter(({ layout }) => isSameGroupLayoutIdentity(layout, last.layout)).length === 1;
    const promotion = consistent && openingPromotion && unique ? last : null;
    const result = closing ? computeClosingDelivery(pairs, promotion ? start + promotion.afterOpeningMs : null) : null;
    return {
        closingControl: result?.closingControl ?? null,
        postPromotion: promotion && result
            ? computePostPromotionConvergence({ pairs, promotion, start, end, delivery: result.delivery })
            : null,
        opening,
        closing,
        commonWindowMs,
        openingPromotion,
        promotions,
        longestPromotionFreeMs: openingPromotion && promotions && consistent
            ? computeLongestGap(promotions, commonWindowMs)
            : null
    };
}

function agreedLayout(pairs: SendPair[], phase: 'opening' | 'closing'): GroupLayoutIdentity | null {
    const layouts = computeSendLayouts(pairs.map((pair) => pair[phase].layout));
    return layouts.status === 'agreed' ? layouts.groups[0].identity : null;
}

function computeLongestGap(promotions: RtcLayoutPromotion[], duration: number): number {
    let prior = 0;
    let longest = 0;
    for (const promotion of promotions) {
        longest = Math.max(longest, promotion.afterOpeningMs - prior);
        prior = promotion.afterOpeningMs;
    }
    return Math.max(longest, duration - prior);
}
