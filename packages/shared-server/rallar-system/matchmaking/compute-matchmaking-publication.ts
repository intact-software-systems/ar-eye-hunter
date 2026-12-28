import { jsonEquals } from '@shared/repository/state-utils.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import {
    computeViewInvalidationPublication,
    type ViewInvalidationPublication,
    type ViewInvalidationPublicationInput
} from '../websocket/outbox/compute-view-invalidation-publication.ts';
import { activeMatchmakingSearches, type MatchmakingPool, type MatchmakingTransition } from './matchmaking-pool.ts';

export interface MatchmakingPublicationInput {
    readonly before: MatchmakingPool;
    readonly previousRevision: number;
    readonly transition: MatchmakingTransition;
    readonly publication: Pick<
        ViewInvalidationPublicationInput,
        'serviceId' | 'traceId' | 'createdAtEpochMs' | 'retentionMs'
    >;
}

export function computeMatchmakingPublication(input: MatchmakingPublicationInput): ViewInvalidationPublication {
    const before = accountViews(input.before);
    const after = accountViews(input.transition.pool);
    const principalIds = [...new Set([...before.keys(), ...after.keys()])]
        .filter((principalId) => !jsonEquals(before.get(principalId), after.get(principalId)));
    const facts = {
        ...input.publication,
        scope: input.before.scope,
        changeId: computeSha256CanonicalJson({
            scope: input.before.scope,
            previousRevision: input.previousRevision,
            pool: input.transition.pool,
            finished: input.transition.finished
        })
    };
    const groups = new Map<string, string>();
    for (
        const ticket of [
            ...activeMatchmakingSearches(input.before),
            ...activeMatchmakingSearches(input.transition.pool)
        ]
    ) {
        if (ticket.gathering) {
            groups.set(ticket.principalId, ticket.gathering.groupId);
        }
    }
    const changed = new Set([...principalIds, ...input.transition.finished.map((search) => search.principalId)]);
    const publications = [
        computeViewInvalidationPublication({
            ...facts,
            resource: 'matchmaking',
            principalIds: [...changed].filter((id) => !groups.has(id))
        })
    ];
    for (const [principalId, groupId] of groups) {
        if (changed.has(principalId)) {
            publications.push(
                computeViewInvalidationPublication({
                    ...facts,
                    resource: 'room-access',
                    groupId,
                    principalIds: [principalId]
                })
            );
        }
    }
    return {
        outbox: publications.flatMap((row) => row.outbox),
        provenance: publications.flatMap((row) => row.provenance)
    };
}

function accountViews(pool: MatchmakingPool): ReadonlyMap<string, object> {
    const views = new Map<string, object>();
    for (const search of pool.searching) {
        views.set(search.principalId, search);
    }
    for (const proposal of pool.proposals) {
        for (const participant of proposal.participants) {
            views.set(participant.principalId, proposal);
        }
    }
    return views;
}
