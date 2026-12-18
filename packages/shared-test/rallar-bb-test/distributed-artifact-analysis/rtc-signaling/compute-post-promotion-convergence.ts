import { isApiJsonObject, type ApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import {
    isGroupLayoutIdentity,
    isSameGroupLayoutIdentity
} from '../../../../shared/api/group-lifecycle/group-layout-identity.ts';
import { isIdentityList, isSameIdentitySet } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { matchesFleetRoom } from '../mixed-rtc/decode-fleet-formation-diagnostic.ts';
import type { ClosingDelivery } from './compute-control-delivery.ts';
import type { SendPair } from './decode-send-pair.ts';
import type { RtcLayoutPromotion } from './read-rtc-layout-promotions.ts';

export interface PostPromotionConvergence extends ClosingDelivery {
    readonly phase: 'before-opening' | 'common-window';
    readonly acceptedAgents: number;
    readonly allAcceptedMs: number | null;
    readonly formationReadyAgents: number;
    readonly readyAgents: number;
    readonly readyAtSendWithoutPriorConfirmationAgents: number;
    readonly allReadyMs: number | null;
    readonly observedReadyUntilClosingMs: number | null;
}

interface PostPromotionInput {
    readonly pairs: readonly SendPair[];
    readonly promotion: RtcLayoutPromotion;
    readonly start: number;
    readonly end: number;
    readonly delivery: ClosingDelivery;
}

// Durations are relative to the final promotion. Formation diagnostics sample the room,
// so the observed interval cannot rule out a transient change between observations.
export function computePostPromotionConvergence(
    { pairs, promotion, start, end, delivery }: PostPromotionInput
): PostPromotionConvergence | null {
    const promoted = start + promotion.afterOpeningMs;
    const beforeOpening = promotion.afterOpeningMs <= 0;
    if (
        beforeOpening && (
            promotion.rtt !== 'matched' || promotion.work?.workKind !== 'rtt-refresh' ||
            pairs.some((pair) => pair.opening.at <= promoted)
        )
    ) {
        return null;
    }
    let formationReadyAgents = 0;
    let readyAtSendWithoutPriorConfirmationAgents = 0;
    const accepted: number[] = [];
    const ready: number[] = [];
    for (const pair of pairs) {
        const { acceptedAt, readyAt, formationReady } = observeFinalLayout(pair, promoted, end);
        if (formationReady) {
            formationReadyAgents++;
        }
        if (acceptedAt !== undefined) {
            accepted.push(acceptedAt);
        }
        if (readyAt !== undefined) {
            ready.push(readyAt);
        }
        else if (pair.closing.readyAtSend) {
            readyAtSendWithoutPriorConfirmationAgents++;
        }
    }
    const allReady = ready.length === pairs.length ? Math.max(...ready) : null;
    return {
        phase: beforeOpening ? 'before-opening' : 'common-window',
        acceptedAgents: accepted.length,
        allAcceptedMs: accepted.length === pairs.length ? Math.max(...accepted) - promoted : null,
        formationReadyAgents,
        readyAgents: ready.length,
        readyAtSendWithoutPriorConfirmationAgents,
        allReadyMs: allReady === null ? null : allReady - promoted,
        observedReadyUntilClosingMs: allReady === null ? null : end - allReady,
        ...delivery
    };
}

function observeFinalLayout({ opening, closing, agent }: SendPair, promoted: number, end: number) {
    let formationReady = false;
    let acceptedAt: number | undefined;
    let readyAt: number | undefined;
    let lastClose = -Infinity;
    for (const peer of closing.desired) {
        for (const at of agent.closes.get(peer) ?? []) {
            if (at < end) {
                lastClose = Math.max(lastClose, at);
            }
        }
    }
    const samples = agent.formations.flatMap(({ at, data }) => {
        if (
            at < promoted || at >= end || !isApiJsonObject(data.roomRef) ||
            !matchesFleetRoom(data, closing.room) || !isApiJsonObject(data.room)
        ) {
            return [];
        }
        return [{ at, room: data.room, formation: true }];
    });
    if (opening.at > promoted && opening.selection.readyPeerIds !== undefined) {
        samples.push({ at: opening.at, room: opening.selection, formation: false });
    }
    // No event has precedence within a millisecond. Require unanimous evidence at that instant.
    const grouped = Map.groupBy(samples.sort((a, b) => a.at - b.at), (sample) => sample.at);
    for (const [at, group] of grouped) {
        const states = group.map(({ room }) => observeRoom(room, closing));
        if (states.includes('unconfirmed')) {
            acceptedAt = undefined;
        }
        else {
            acceptedAt ??= at;
        }
        if (at > lastClose && states.every((state) => state === 'ready')) {
            formationReady ||= group.some((sample) => sample.formation);
            readyAt ??= at;
        }
        else {
            formationReady = false;
            readyAt = undefined;
        }
    }
    return { acceptedAt, readyAt, formationReady };
}

function observeRoom(room: ApiJsonObject, closing: SendPair['closing']) {
    const { acceptedLayoutIdentity, desiredPeerIds, readyPeerIds, state } = room;
    if (
        !isGroupLayoutIdentity(acceptedLayoutIdentity) ||
        !isSameGroupLayoutIdentity(acceptedLayoutIdentity, closing.layout) ||
        !isIdentityList(desiredPeerIds) || desiredPeerIds.length === 0 ||
        desiredPeerIds.length !== closing.desired.size ||
        !desiredPeerIds.every((peer) => closing.desired.has(peer))
    ) {
        return 'unconfirmed';
    }
    return state === 'open' && isIdentityList(readyPeerIds) && isSameIdentitySet(readyPeerIds, desiredPeerIds)
        ? 'ready'
        : 'accepted';
}
