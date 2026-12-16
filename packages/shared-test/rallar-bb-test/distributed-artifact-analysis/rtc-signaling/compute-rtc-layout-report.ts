import { isApiJsonObject, type ApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import { isSameGroupRef } from '../../../../shared/api/api-type-utils.ts';
import {
    isGroupLayoutIdentity,
    isSameGroupLayoutIdentity,
    type GroupLayoutIdentity
} from '../../../../shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef } from '../../../../shared/api/group-types.ts';
import { decodeExactGroupRef } from '../../../../shared/encoding/decode-exact-group-ref.ts';
import { isIdentityList } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { decodeRtcPeerSendStatus } from '../../runtime/decode-rtc-peer-send-status.ts';
import { isNonEmptyText } from '../artifact-json-value-guards.ts';
import { computeSendLayouts } from '../mixed-rtc/qualification/compute-layout-agreement.ts';
import {
    computePostPromotionConvergence,
    type PostPromotionConvergence
} from './compute-post-promotion-convergence.ts';
import { readRtcLayoutPromotions, type RtcLayoutPromotion } from './read-rtc-layout-promotions.ts';
import type { AgentObservations, RtcTeardownReportInput } from './read-rtc-teardown-observations.ts';

interface LayoutSend {
    readonly at: number;
    readonly room: GroupRef;
    readonly layout: GroupLayoutIdentity;
    readonly desired: Set<string>;
    readonly sent: Set<string> | undefined;
}
export interface SendPair {
    readonly agent: AgentObservations;
    readonly opening: LayoutSend;
    readonly closing: LayoutSend;
}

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
    const pairs = agents.flatMap((agent) => readSendPair(agent) ?? []);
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

function readSendPair(agent: AgentObservations): SendPair | undefined {
    const { openingLayout, closingLayout, sends } = agent;
    if (
        openingLayout === undefined || closingLayout === undefined || openingLayout >= closingLayout ||
        sends.length !== 2
    ) {
        return undefined;
    }
    const opening = readSend(sends.find(({ at }) => at >= openingLayout && at < closingLayout));
    const closing = readSend(sends.find(({ at }) => at >= closingLayout));
    if (!opening || !closing || !isSameGroupRef(opening.room, closing.room)) {
        return undefined;
    }
    return { agent, opening, closing };
}

function readSend(send: { at: number; data: ApiJsonObject; } | undefined): LayoutSend | undefined {
    if (!send || !isApiJsonObject(send.data.selection) || !isApiJsonObject(send.data.selection.room)) {
        return undefined;
    }
    const { acceptedLayoutIdentity, desiredPeerIds } = send.data.selection.room;
    if (
        !isGroupLayoutIdentity(acceptedLayoutIdentity) || acceptedLayoutIdentity.state !== 'active' ||
        !isIdentityList(desiredPeerIds)
    ) {
        return undefined;
    }
    try {
        const room = decodeExactGroupRef(send.data.roomRef, 'send');
        return {
            at: send.at,
            room,
            layout: acceptedLayoutIdentity,
            desired: new Set(desiredPeerIds),
            sent: readSentPeers(send.data)
        };
    }
    catch {
        return undefined;
    }
}

function readSentPeers({ peerIds, results }: ApiJsonObject): Set<string> | undefined {
    if (!isIdentityList(peerIds) || !Array.isArray(results) || results.length !== peerIds.length) {
        return undefined;
    }
    const remaining = new Set(peerIds);
    const sent = new Set<string>();
    for (const row of results) {
        if (
            !isApiJsonObject(row) || !isNonEmptyText(row.peerId) || !remaining.delete(row.peerId) ||
            !isApiJsonObject(row.result) || typeof row.result.status !== 'string'
        ) {
            return undefined;
        }
        const status = decodeRtcPeerSendStatus(row.result.status);
        if (!status) {
            return undefined;
        }
        if (status === 'sent') {
            sent.add(row.peerId);
        }
    }
    return sent;
}

// Local fleet only. Intersect all send windows so an early opener or late closer cannot widen the observation.
function computeWindow(pairs: SendPair[], apiTimings: Iterable<string>): LayoutWindow {
    const first = pairs[0];
    const missing = {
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
    const final = promotions?.at(-1)?.layout ?? opening;
    const consistent = opening && closing && final && isSameGroupLayoutIdentity(final, closing);
    const last = promotions?.at(-1);
    const unique = last &&
        promotions?.filter(({ layout }) => isSameGroupLayoutIdentity(layout, last.layout)).length === 1;
    return {
        postPromotion: consistent && openingPromotion && unique && !isSameGroupLayoutIdentity(opening, last.layout)
            ? computePostPromotionConvergence(pairs, start + last.afterOpeningMs, end)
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
