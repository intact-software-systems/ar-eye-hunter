import {
    isSameGroupLayoutIdentity,
    type GroupLayoutIdentity
} from '../../../../../shared/api/group-lifecycle/group-layout-identity.ts';

import { isSameIdentitySet } from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';

export interface SendLayouts {
    readonly status: 'agreed' | 'skew' | 'incomplete';
    readonly groups: readonly { readonly identity: GroupLayoutIdentity; readonly agents: number; }[];
    readonly missing: number;
}

export function computeSendLayouts(
    identities: readonly (GroupLayoutIdentity | null | undefined)[],
    planned = identities.length
): SendLayouts {
    const groups: { identity: GroupLayoutIdentity; agents: number; }[] = [];
    let missing = planned - identities.length;
    for (const identity of identities) {
        if (identity?.state !== 'active') {
            missing++;
            continue;
        }
        const group = groups.find((row) => isSameGroupLayoutIdentity(row.identity, identity));
        if (group) {
            group.agents++;
        }
        else {
            groups.push({ identity, agents: 1 });
        }
    }
    const status = missing || groups.length === 0 ? 'incomplete' : groups.length === 1 ? 'agreed' : 'skew';
    return { status, groups, missing };
}

export interface LayoutObservation {
    readonly agentId: string;
    readonly state: string;
    readonly acceptedLayoutIdentity: GroupLayoutIdentity | undefined;
    readonly desiredPeerIds: readonly string[];
    readonly readyPeerIds: readonly string[];
}

export type LayoutAgreement =
    | { readonly status: 'incomplete' | 'diverged'; readonly identity: undefined; }
    | { readonly status: 'ready'; readonly identity: GroupLayoutIdentity; };

export function computeLayoutAgreement(
    expected: readonly string[],
    observations: readonly LayoutObservation[]
): LayoutAgreement {
    const roster = new Set(expected);
    const neighbors = new Map<string, readonly string[]>();
    const incomplete = { status: 'incomplete', identity: undefined } as const;
    if (roster.size < 2 || roster.size !== expected.length || observations.length !== roster.size) {
        return incomplete;
    }
    for (const { agentId, state, desiredPeerIds, readyPeerIds } of observations) {
        const desired = new Set(desiredPeerIds);
        if (
            state !== 'open' || !roster.has(agentId) || neighbors.has(agentId) || !desired.size ||
            desired.has(agentId) ||
            desired.size !== desiredPeerIds.length || desiredPeerIds.some((id) => !roster.has(id)) ||
            !isSameIdentitySet(desiredPeerIds, readyPeerIds)
        ) {
            return incomplete;
        }
        neighbors.set(agentId, desiredPeerIds);
    }
    const layouts = computeSendLayouts(observations.map((row) => row.acceptedLayoutIdentity));
    if (layouts.status === 'incomplete') {
        return incomplete;
    }
    if (
        layouts.status === 'skew' || computeReachableCount(neighbors) !== roster.size ||
        observations.some((row) => row.desiredPeerIds.some((peer) => !neighbors.get(peer)?.includes(row.agentId)))
    ) {
        return { status: 'diverged', identity: undefined };
    }
    return { status: 'ready', identity: layouts.groups[0].identity };
}

export function computeReachableCount(neighbors: ReadonlyMap<string, readonly string[]>): number {
    const first = neighbors.keys().next().value;
    if (!first) {
        return 0;
    }
    const reached = new Set([first]);
    for (const session of reached) {
        for (const peer of neighbors.get(session) ?? []) {
            if (neighbors.has(peer)) {
                reached.add(peer);
            }
        }
    }
    return reached.size;
}
