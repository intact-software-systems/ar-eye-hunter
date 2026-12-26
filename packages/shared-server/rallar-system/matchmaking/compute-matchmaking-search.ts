import { requireEpoch } from '@shared/api/exact-object-decoding.ts';
import type { MatchmakingPolicy } from '@shared/api/matchmaking/matchmaking-policy.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import { decodeMatchmakingPartySearches, type MatchmakingPartySearch } from './matchmaking-party-search.ts';
import {
    activeMatchmakingSearches,
    finishMatchmakingSearch,
    selectOpposingParties,
    type MatchmakingActor,
    type MatchmakingInput,
    type MatchmakingIntent,
    type MatchmakingProposal,
    type MatchmakingSearch,
    type MatchmakingTransition
} from './matchmaking-pool.ts';

interface MatchmakingCohortInput {
    readonly scope: StateScope;
    readonly policy: MatchmakingPolicy;
    readonly nowEpochMs: number;
    readonly queued: readonly MatchmakingSearch[];
    readonly partySearches: readonly MatchmakingPartySearch[];
    readonly opponents: boolean;
}

interface MatchmakingCohorts {
    readonly searching: readonly MatchmakingSearch[];
    readonly proposals: readonly MatchmakingProposal[];
}

interface MatchmakingUnit {
    readonly searches: readonly MatchmakingSearch[];
    readonly opponents: boolean;
}

export function computeMatchmakingSearch(
    input: MatchmakingInput,
    previous: MatchmakingTransition,
    command: Exclude<MatchmakingIntent, { action: 'expire'; }>
): MatchmakingTransition {
    const { pool } = previous;
    const active = activeMatchmakingSearches(pool);
    const party = command.action === 'start-party' ? command.party : null;
    const actors = party === null ? [command] : party.members;
    const opponents = command.action === 'start-party' && command.opponents === true;
    if (opponents && !input.policy.opposingPartySizes?.includes(actors.length)) {
        return { ...previous, searchId: command.searchId, rejection: 'opponents-unavailable' };
    }
    const principals = new Set(actors.map((actor) => actor.principalId));
    if (
        actors.length > input.policy.players || principals.size !== actors.length ||
        !principals.has(command.principalId) || (party && party.leaderPrincipalId !== command.principalId) ||
        active.some((search) => principals.has(search.principalId))
    ) {
        return { ...previous, searchId: command.searchId, rejection: 'search-not-current' };
    }
    if (active.length + actors.length > input.policy.maxSearching) {
        return { ...previous, searchId: command.searchId, rejection: 'search-capacity' };
    }
    const additions = createMatchmakingSearches(command, actors, input.policy.searchTimeoutMs);
    if (additions.some((search) => active.some((current) => current.searchId === search.searchId))) {
        return { ...previous, searchId: command.searchId, rejection: 'search-not-current' };
    }
    if (additions[0]!.expiresAtEpochMs <= input.nowEpochMs) {
        const expired = additions.map((search) => finishMatchmakingSearch(search, 'search-timeout', input.nowEpochMs));
        return { ...previous, searchId: command.searchId, finished: [...previous.finished, ...expired] };
    }

    const partySearches = party === null ? previous.partySearches : [...previous.partySearches, {
        ref: party.ref,
        rosterRevision: party.rosterRevision,
        leaderPrincipalId: party.leaderPrincipalId,
        searchIds: additions.map((search) => search.searchId),
        ...(opponents && { opponents: true as const })
    }];
    const queued = [...pool.searching, ...additions];
    decodeMatchmakingPartySearches(partySearches, { ...pool, searching: queued });
    const { policy, nowEpochMs } = input;
    const formed = computeMatchmakingCohorts({
        scope: pool.scope,
        policy,
        nowEpochMs,
        queued,
        partySearches,
        opponents
    });
    return {
        ...previous,
        searchId: command.searchId,
        partySearches,
        pool: { ...pool, searching: formed.searching, proposals: [...pool.proposals, ...formed.proposals] }
    };
}

function createMatchmakingSearches(
    command: Exclude<MatchmakingIntent, { action: 'expire'; }>,
    actors: readonly MatchmakingActor[],
    searchTimeoutMs: number
): MatchmakingSearch[] {
    const party = command.action === 'start-party' ? command.party : null;
    requireEpoch(command.capturedAtEpochMs, 'Captured search time');
    return actors.toSorted((left, right) =>
        Number(right.principalId === command.principalId) - Number(left.principalId === command.principalId) ||
        (left.principalId < right.principalId ? -1 : left.principalId > right.principalId ? 1 : 0)
    ).map((actor) => ({
        principalId: actor.principalId,
        sessionId: actor.sessionId,
        sessionIssuedAtEpochMs: actor.sessionIssuedAtEpochMs,
        sessionExpiresAtEpochMs: actor.sessionExpiresAtEpochMs,
        searchId: actor.principalId === command.principalId ? command.searchId : computeSha256CanonicalJson({
            partyRef: party!.ref,
            searchId: command.searchId,
            principalId: actor.principalId
        }),
        createdAtEpochMs: command.capturedAtEpochMs,
        expiresAtEpochMs: command.capturedAtEpochMs + searchTimeoutMs
    }));
}

function computeMatchmakingCohorts(input: MatchmakingCohortInput): MatchmakingCohorts {
    let units = computeOrderedUnits(input.queued, input.partySearches);
    const proposals: MatchmakingProposal[] = [];
    while (units.length > 0) {
        const eligible = units.filter((unit) => unit.opponents === input.opponents);
        const selected = input.opponents
            ? selectOpposingParties(eligible, (a, b) => a.searches.length === b.searches.length)
            : selectWholeCohort(eligible, input.policy.players);
        if (!selected?.length) {
            break;
        }
        const cohort = selected.flatMap((unit) => unit.searches);
        const leader = cohort[0]!;
        proposals.push({
            roomRef: { ...input.scope, groupId: `match-${leader.searchId}` },
            leaderPrincipalId: leader.principalId,
            createdAtEpochMs: input.nowEpochMs,
            expiresAtEpochMs: input.nowEpochMs + input.policy.confirmationTimeoutMs,
            participants: cohort.map((search) => ({ ...search, confirmedAtEpochMs: null }))
        });
        const consumed = new Set(selected);
        units = units.filter((unit) => !consumed.has(unit));
    }
    return { searching: units.flatMap((unit) => unit.searches), proposals };
}

function computeOrderedUnits(
    queued: readonly MatchmakingSearch[],
    parties: readonly MatchmakingPartySearch[]
): MatchmakingUnit[] {
    const byId = new Map(queued.map((search) => [search.searchId, search]));
    const grouped = new Set(parties.flatMap((party) => party.searchIds));
    return [
        ...parties.filter((party) => byId.has(party.searchIds[0]!)).map((party) => ({
            searches: party.searchIds.map((id) => byId.get(id)!),
            opponents: party.opponents === true
        })),
        ...queued.filter((search) => !grouped.has(search.searchId)).map((search) => ({
            searches: [search],
            opponents: false
        }))
    ].sort((left, right) => {
        const a = left.searches[0]!;
        const b = right.searches[0]!;
        return a.createdAtEpochMs - b.createdAtEpochMs ||
            (a.searchId < b.searchId ? -1 : a.searchId > b.searchId ? 1 : 0);
    });
}

/** Pick the earliest whole units that can fill the match; an oversized remainder never splits a party. */
function selectWholeCohort(units: readonly MatchmakingUnit[], capacity: number): readonly MatchmakingUnit[] {
    const possible = Array.from({ length: units.length + 1 }, () => new Uint8Array(capacity + 1));
    possible[units.length]![0] = 1;
    for (let index = units.length - 1; index >= 0; index--) {
        const size = units[index]!.searches.length;
        for (let seats = 0; seats <= capacity; seats++) {
            possible[index]![seats] = possible[index + 1]![seats]! ||
                (seats >= size ? possible[index + 1]![seats - size]! : 0);
        }
    }
    if (possible[0]![capacity] !== 1) {
        return [];
    }
    const selected: MatchmakingUnit[] = [];
    let remaining = capacity;
    for (const [index, unit] of units.entries()) {
        if (remaining >= unit.searches.length && possible[index + 1]![remaining - unit.searches.length] === 1) {
            selected.push(unit);
            remaining -= unit.searches.length;
        }
        if (remaining === 0) {
            break;
        }
    }
    return selected;
}
