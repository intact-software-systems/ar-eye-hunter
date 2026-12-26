import {
    requireEpoch,
    requireExactKeys,
    requireExactOptionalKeys,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { MatchSide } from '@shared/api/matchmaking/match-side.ts';
import { decodeOpposingPartySize } from '@shared/api/matchmaking/matchmaking-policy.ts';
import { decodePartyRef } from '@shared/api/parties/party-request.ts';
import type { PartyRef } from '@shared/api/parties/party.ts';
import { decodeStateScope } from '@shared/api/state-types.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import type { RuntimeStateEntry } from '../../runtime-state/runtime-state-repository.ts';
import { groupStateScopeStorageKey } from '../group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import type {
    MatchmakingActor,
    MatchmakingPool,
    MatchmakingProposal,
    MatchmakingSearch
} from './matchmaking-pool.ts';

export interface MatchmakingPartyStart {
    readonly ref: PartyRef;
    readonly rosterRevision: number;
    readonly leaderPrincipalId: string;
    readonly members: readonly MatchmakingActor[];
}

export interface MatchmakingPartySearch {
    readonly ref: PartyRef;
    readonly rosterRevision: number;
    readonly leaderPrincipalId: string;
    readonly searchIds: readonly string[];
    readonly opponents?: true;
}

export const MATCHMAKING_PARTIES_NAMESPACE = 'matchmaking:parties';

interface MatchmakingSearchPhase {
    readonly search: MatchmakingSearch;
    readonly phase: string | null;
}

/** Party bindings extend the pool without changing existing individual search or result records. */
export function decodeMatchmakingPartySearches(
    value: unknown,
    pool: MatchmakingPool
): readonly MatchmakingPartySearch[] {
    if (!Array.isArray(value) || value.length > 1024) {
        throw new TypeError('Matchmaking party bindings must be an array');
    }
    const searches = new Map<string, MatchmakingSearchPhase>([
        ...pool.searching.map((search) => [search.searchId, { search, phase: null }] as const),
        ...pool.proposals.flatMap((proposal) =>
            proposal.participants.map((search) =>
                [search.searchId, { search, phase: proposal.roomRef.groupId }] as const
            )
        )
    ]);
    const partyIds = new Set<string>();
    const bound = new Set<string>();
    const bindings = value.map(decodePartyBinding);
    for (const binding of bindings) {
        const { ref } = binding;
        if (
            ref.applicationId !== pool.scope.applicationId || ref.workspaceId !== pool.scope.workspaceId ||
            partyIds.has(ref.partyId)
        ) {
            throw new TypeError('Matchmaking party identity differs or is duplicated');
        }
        partyIds.add(ref.partyId);
        assertWholeParty(binding, searches);
        for (const id of binding.searchIds) {
            if (bound.has(id)) {
                throw new TypeError('Matchmaking party has overlapping search identities');
            }
            bound.add(id);
        }
    }
    for (const proposal of pool.proposals) {
        resolveOpposingParties(proposal, bindings);
    }
    return bindings;
}

function decodePartyBinding(value: unknown): MatchmakingPartySearch {
    const record = requireRecord(value, 'Matchmaking party binding');
    requireExactOptionalKeys({
        value: record,
        required: ['ref', 'rosterRevision', 'leaderPrincipalId', 'searchIds'],
        optional: ['opponents'],
        label: 'Matchmaking party binding'
    });
    const ref = decodePartyRef(record.ref);
    requireEpoch(record.rosterRevision, 'Matchmaking party roster revision');
    requireString(record.leaderPrincipalId, 'Matchmaking party leader');
    if (!Array.isArray(record.searchIds) || record.searchIds.length < 1 || record.searchIds.length > 16) {
        throw new TypeError('Matchmaking party roster size is invalid');
    }
    const searchIds = record.searchIds.map((identity) => {
        requireString(identity, 'Matchmaking party search identity');
        return identity;
    });
    const binding = {
        ref,
        rosterRevision: record.rosterRevision,
        leaderPrincipalId: record.leaderPrincipalId,
        searchIds
    };
    if (!Object.hasOwn(record, 'opponents')) {
        return binding;
    }
    if (record.opponents !== true) {
        throw new TypeError('Matchmaking party opponent request is invalid');
    }
    decodeOpposingPartySize(searchIds.length);
    return { ...binding, opponents: true };
}

function assertWholeParty(
    binding: MatchmakingPartySearch,
    searches: ReadonlyMap<string, MatchmakingSearchPhase>
): void {
    const first = searches.get(binding.searchIds[0]!);
    if (!first || first.search.principalId !== binding.leaderPrincipalId) {
        throw new TypeError('Matchmaking party has missing or inconsistent leadership');
    }
    for (const identity of binding.searchIds) {
        const current = searches.get(identity);
        if (
            !current || current.search.gathering || current.phase !== first.phase ||
            current.search.createdAtEpochMs !== first.search.createdAtEpochMs ||
            current.search.expiresAtEpochMs !== first.search.expiresAtEpochMs
        ) {
            throw new TypeError('Matchmaking party has split phases, lifetimes or leadership');
        }
    }
}

/** Whole, disjoint bindings already belong to one phase. Two equal sides must exhaust this proposal. */
function resolveOpposingParties(
    proposal: MatchmakingProposal,
    bindings: readonly MatchmakingPartySearch[]
): readonly [MatchmakingPartySearch, MatchmakingPartySearch] | undefined {
    const participants = new Set(proposal.participants.map((player) => player.searchId));
    const sides = bindings.filter((party) => party.opponents && participants.has(party.searchIds[0]!));
    if (sides.length === 0) {
        return undefined;
    }
    const [first, second] = sides;
    if (
        !first || !second || sides.length !== 2 || first.searchIds.length !== second.searchIds.length ||
        first.searchIds.length * 2 !== participants.size
    ) {
        throw new TypeError('Matchmaking proposal requires two complete equal opposing parties');
    }
    return [first, second];
}

/** The same roster binding determines the side shown at confirmation and written at admission. */
export function matchSidesBySearch(
    proposal: MatchmakingProposal,
    bindings: readonly MatchmakingPartySearch[]
): ReadonlyMap<string, MatchSide> {
    const sides = resolveOpposingParties(proposal, bindings);
    const assignments = new Map<string, MatchSide>();
    if (sides) {
        for (const searchId of sides[0].searchIds) {
            assignments.set(searchId, 'a');
        }
        for (const searchId of sides[1].searchIds) {
            assignments.set(searchId, 'b');
        }
    }
    return assignments;
}

export function decodeMatchmakingPartyEntry(
    entry: RuntimeStateEntry | undefined,
    pool: MatchmakingPool
): readonly MatchmakingPartySearch[] {
    if (entry === undefined) {
        return [];
    }
    if (entry.key !== groupStateScopeStorageKey(pool.scope) || entry.expireAtTimestamp !== NEVER_EXPIRE_AT_TIMESTAMP) {
        throw new TypeError('Matchmaking party storage identity or lifetime differs');
    }
    const record = requireRecord(JSON.parse(entry.value), 'Matchmaking party storage');
    requireExactKeys(record, ['scope', 'parties'], 'Matchmaking party storage');
    const scope = decodeStateScope(record.scope);
    if (scope.applicationId !== pool.scope.applicationId || scope.workspaceId !== pool.scope.workspaceId) {
        throw new TypeError('Matchmaking party storage scope differs');
    }
    return decodeMatchmakingPartySearches(record.parties, pool);
}
