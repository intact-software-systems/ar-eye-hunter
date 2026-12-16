import { isApiJsonObject } from '../../../../shared/api/api-json-value.ts';
import {
    isGroupLayoutIdentity,
    isSameGroupLayoutIdentity
} from '../../../../shared/api/group-lifecycle/group-layout-identity.ts';
import { isIdentityList, isSameIdentitySet } from '../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import { matchesFleetRoom } from '../mixed-rtc/decode-fleet-formation-diagnostic.ts';
import type { SendPair } from './compute-rtc-layout-report.ts';

import { computeClosingDelivery, type ClosingDelivery } from './compute-closing-delivery.ts';

export interface PostPromotionConvergence extends ClosingDelivery {
    readonly acceptedAgents: number;
    readonly allAcceptedMs: number | null;
    readonly readyAgents: number;
    readonly allReadyMs: number | null;
    readonly observedReadyUntilClosingMs: number | null;
}

// Durations are relative to the final promotion. Formation diagnostics sample the room,
// so the observed interval cannot rule out a transient change between observations.
export function computePostPromotionConvergence(
    pairs: readonly SendPair[],
    promoted: number,
    end: number
): PostPromotionConvergence {
    const accepted: number[] = [];
    const ready: number[] = [];
    for (const pair of pairs) {
        const { acceptedAt, readyAt } = observeFinalLayout(pair, promoted, end);
        if (acceptedAt !== undefined) {
            accepted.push(acceptedAt);
        }
        if (readyAt !== undefined) {
            ready.push(readyAt);
        }
    }
    const allReady = ready.length === pairs.length ? Math.max(...ready) : null;
    return {
        acceptedAgents: accepted.length,
        allAcceptedMs: accepted.length === pairs.length ? Math.max(...accepted) - promoted : null,
        readyAgents: ready.length,
        allReadyMs: allReady === null ? null : allReady - promoted,
        observedReadyUntilClosingMs: allReady === null ? null : end - allReady,
        ...computeClosingDelivery(pairs, promoted)
    };
}

function observeFinalLayout({ closing, agent }: SendPair, promoted: number, end: number) {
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
    const samples = agent.formations.filter(({ at }) => at >= promoted && at < end).sort((a, b) => a.at - b.at);
    for (const { at, data } of samples) {
        if (!isApiJsonObject(data.roomRef) || !matchesFleetRoom(data, closing.room) || !isApiJsonObject(data.room)) {
            continue;
        }
        const { acceptedLayoutIdentity, desiredPeerIds, readyPeerIds, state } = data.room;
        if (
            !isGroupLayoutIdentity(acceptedLayoutIdentity) ||
            !isSameGroupLayoutIdentity(acceptedLayoutIdentity, closing.layout) ||
            !isIdentityList(desiredPeerIds) || desiredPeerIds.length === 0 ||
            desiredPeerIds.length !== closing.desired.size ||
            !desiredPeerIds.every((peer) => closing.desired.has(peer))
        ) {
            acceptedAt = undefined;
            readyAt = undefined;
            continue;
        }
        acceptedAt ??= at;
        if (
            at > lastClose && state === 'open' && isIdentityList(readyPeerIds) &&
            isSameIdentitySet(readyPeerIds, desiredPeerIds)
        ) {
            readyAt ??= at;
        }
        else {
            readyAt = undefined;
        }
    }
    return { acceptedAt, readyAt };
}
