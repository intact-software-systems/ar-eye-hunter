import { requireEpoch } from '@shared/api/exact-object-decoding.ts';
import { sameEventMatchFormat } from '@shared/api/matchmaking/event-match.ts';
import type { MatchmakingPolicy } from '@shared/api/matchmaking/matchmaking-policy.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import { decodeMatchmakingPartySearches, type MatchmakingPartySearch } from './matchmaking-party-search.ts';
import {
    activeMatchmakingSearches,
    canMatchGatherings,
    compareMatchmakingSearches,
    finishMatchmakingSearch,
    gatheringDeadline,
    selectOpposingParties,
    selectWholeCohort,
    type MatchmakingActor,
    type MatchmakingInput,
    type MatchmakingProposal,
    type MatchmakingSearch,
    type MatchmakingSearchIntent,
    type MatchmakingTransition,
    type MatchmakingUnit
} from './matchmaking-pool.ts';

interface MatchmakingCohortInput {
    readonly scope: StateScope;
    readonly policy: MatchmakingPolicy;
    readonly nowEpochMs: number;
    readonly queued: readonly MatchmakingSearch[];
    readonly partySearches: readonly MatchmakingPartySearch[];
    readonly command: MatchmakingSearchIntent;
}

interface MatchmakingCohorts {
    readonly searching: readonly MatchmakingSearch[];
    readonly proposals: readonly MatchmakingProposal[];
}

interface SearchEligibility {
    readonly command: MatchmakingSearchIntent;
    readonly actors: readonly MatchmakingActor[];
    readonly active: readonly MatchmakingSearch[];
}

export function computeMatchmakingSearch(
    input: MatchmakingInput,
    previous: MatchmakingTransition,
    command: MatchmakingSearchIntent
): MatchmakingTransition {
    const { pool } = previous;
    const active = activeMatchmakingSearches(pool);
    const actors = command.action === 'start-party' ? command.party.members : [command];
    const rejection = searchRefusal({ command, actors, active }, input);
    if (rejection) {
        return { ...previous, searchId: command.searchId, rejection };
    }
    const additions = createMatchmakingSearches(command, actors, input.policy.searchTimeoutMs);
    if (additions.some((search) => active.some((current) => current.searchId === search.searchId))) {
        return { ...previous, searchId: command.searchId, rejection: 'search-not-current' };
    }
    const partySearches = command.action !== 'start-party' ? previous.partySearches : [...previous.partySearches, {
        ref: command.party.ref,
        rosterRevision: command.party.rosterRevision,
        leaderPrincipalId: command.party.leaderPrincipalId,
        searchIds: additions.map((search) => search.searchId),
        ...(command.opponents && { opponents: true as const })
    }];
    if (additions[0]!.expiresAtEpochMs <= input.nowEpochMs) {
        const expired = additions.map((search) => finishMatchmakingSearch(search, 'search-timeout', input.nowEpochMs));
        return {
            ...previous,
            searchId: command.searchId,
            expiredArrival: computeOrderedUnits(additions, partySearches)[0]!,
            finished: [...previous.finished, ...expired]
        };
    }
    const queued = [...pool.searching, ...additions];
    decodeMatchmakingPartySearches(partySearches, { ...pool, searching: queued });
    const { policy, nowEpochMs } = input;
    const formed = computeMatchmakingCohorts({ scope: pool.scope, policy, nowEpochMs, queued, partySearches, command });
    return {
        ...previous,
        searchId: command.searchId,
        partySearches,
        pool: { ...pool, searching: formed.searching, proposals: [...pool.proposals, ...formed.proposals] }
    };
}

function searchRefusal(
    { command, actors, active }: SearchEligibility,
    { policy, nowEpochMs }: MatchmakingInput
): MatchmakingTransition['rejection'] {
    if (command.action === 'start-event') {
        const gathering = command.gathering;
        if (
            gathering.size < 1 || gathering.size >= gathering.capacity ||
            !policy.eventFormats?.some((format) => sameEventMatchFormat(format, gathering))
        ) {
            return 'opponents-unavailable';
        }
        if (
            gatheringDeadline(command) <= nowEpochMs ||
            active.some((search) => search.gathering?.groupId === gathering.groupId)
        ) {
            return 'search-not-current';
        }
    }
    if (command.action === 'start-party' && command.opponents && !policy.opposingPartySizes?.includes(actors.length)) {
        return 'opponents-unavailable';
    }
    const principals = new Set(actors.map((actor) => actor.principalId));
    if (
        actors.length > policy.players || principals.size !== actors.length ||
        !principals.has(command.principalId) ||
        (command.action === 'start-party' && command.party.leaderPrincipalId !== command.principalId) ||
        active.some((search) => principals.has(search.principalId))
    ) {
        return 'search-not-current';
    }
    return active.length + actors.length > policy.maxSearching ? 'search-capacity' : null;
}

function createMatchmakingSearches(
    command: MatchmakingSearchIntent,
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
        expiresAtEpochMs: Math.min(command.capturedAtEpochMs + searchTimeoutMs, gatheringDeadline(command)),
        ...(command.action === 'start-event' && { gathering: command.gathering })
    }));
}

function computeMatchmakingCohorts(input: MatchmakingCohortInput): MatchmakingCohorts {
    let units = computeOrderedUnits(input.queued, input.partySearches);
    const proposals: MatchmakingProposal[] = [];
    while (units.length > 0) {
        const selected = selectCohort(units, input);
        if (!selected?.length) {
            break;
        }
        const cohort = selected.flatMap((unit) => unit.searches);
        const leader = cohort[0]!;
        proposals.push({
            roomRef: { ...input.scope, groupId: `match-${leader.searchId}` },
            leaderPrincipalId: leader.principalId,
            createdAtEpochMs: input.nowEpochMs,
            expiresAtEpochMs: Math.min(
                input.nowEpochMs + input.policy.confirmationTimeoutMs,
                ...cohort.map(gatheringDeadline)
            ),
            participants: cohort.map((search) => ({ ...search, confirmedAtEpochMs: null }))
        });
        const consumed = new Set(selected);
        units = units.filter((unit) => !consumed.has(unit));
    }
    return { searching: units.flatMap((unit) => unit.searches), proposals };
}

function selectCohort(
    units: readonly MatchmakingUnit[],
    input: MatchmakingCohortInput
): readonly MatchmakingUnit[] | undefined {
    const { command } = input;
    if (command.action === 'start-event') {
        const events = units.filter((unit) => unit.format === 'event');
        const arrival = events.find((unit) => unit.searches[0]!.searchId === command.searchId);
        if (!arrival) {
            return undefined;
        }
        return selectOpposingParties(
            events,
            (a, b) => canMatchGatherings(a.searches[0]!.gathering!, b.searches[0]!.gathering!),
            arrival
        );
    }
    const format = command.action === 'start-party' && command.opponents ? 'opponents' : 'seats';
    const eligible = units.filter((unit) => unit.format === format);
    return format === 'opponents'
        ? selectOpposingParties(eligible, (a, b) => a.searches.length === b.searches.length)
        : selectWholeCohort(eligible, input.policy.players);
}

export function computeOrderedUnits(
    queued: readonly MatchmakingSearch[],
    parties: readonly MatchmakingPartySearch[]
): MatchmakingUnit[] {
    const byId = new Map(queued.map((search) => [search.searchId, search]));
    const grouped = new Set(parties.flatMap((party) => party.searchIds));
    return [
        ...parties.filter((party) => byId.has(party.searchIds[0]!)).map((party): MatchmakingUnit => ({
            searches: party.searchIds.map((id) => byId.get(id)!),
            format: party.opponents ? 'opponents' : 'seats'
        })),
        ...queued.filter((search) => !grouped.has(search.searchId)).map((search): MatchmakingUnit => ({
            searches: [search],
            format: search.gathering ? 'event' : 'seats'
        }))
    ].sort((left, right) => compareMatchmakingSearches(left.searches[0]!, right.searches[0]!));
}
