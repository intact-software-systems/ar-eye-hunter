import { requireEpoch } from '@shared/api/exact-object-decoding.ts';
import { decodeMatchmakingPolicy } from '@shared/api/matchmaking/matchmaking-policy.ts';

import { computeMatchmakingSearch } from './compute-matchmaking-search.ts';
import { decodeMatchmakingPool } from './decode-matchmaking-pool.ts';
import { decodeMatchmakingPartySearches, type MatchmakingPartySearch } from './matchmaking-party-search.ts';
import { activeMatchmakingSearches, finishMatchmakingSearch } from './matchmaking-pool.ts';
import type {
    MatchmakingActor,
    MatchmakingFinished,
    MatchmakingInput,
    MatchmakingInvalidationInput,
    MatchmakingPool,
    MatchmakingProposal,
    MatchmakingSearch,
    MatchmakingTransition
} from './matchmaking-pool.ts';

interface ConfirmSearchInput {
    readonly previous: MatchmakingTransition;
    readonly current: MatchmakingSearch;
    readonly actor: MatchmakingActor;
    readonly now: number;
}

/** Computes intent only. Admission and the resulting terminal tickets must commit in the same transaction. */
export function computeMatchmaking(
    input: MatchmakingInput,
    stalePrincipals: readonly string[] = []
): MatchmakingTransition {
    decodeMatchmakingPolicy(input.policy);
    const current = computeMatchmakingInvalidation({ ...input, principalIds: stalePrincipals });
    const transition = computeCommand(input, current);
    return retainActiveParties(transition);
}

/** Membership changes cancel reservations without applying search-formation policy. */
export function computeMatchmakingInvalidation(input: MatchmakingInvalidationInput): MatchmakingTransition {
    requireEpoch(input.nowEpochMs, 'Matchmaking invalidation time');
    const pool = decodeMatchmakingPool(input.pool, input.pool.scope);
    const parties = decodeMatchmakingPartySearches(input.partySearches, pool);
    const expired = retainActiveParties(expireSearches(pool, parties, input.nowEpochMs));
    if (!input.principalIds.length) {
        return expired;
    }
    return retainActiveParties(invalidateSearches(expired, input.principalIds, input.nowEpochMs));
}

function retainActiveParties(transition: MatchmakingTransition): MatchmakingTransition {
    const activeIds = new Set(activeMatchmakingSearches(transition.pool).map((search) => search.searchId));
    return {
        ...transition,
        partySearches: transition.partySearches.filter((party) => party.searchIds.some((id) => activeIds.has(id)))
    };
}

function computeCommand(input: MatchmakingInput, expired: MatchmakingTransition): MatchmakingTransition {
    const command = input.command;
    if (command.action === 'expire') {
        return expired;
    }
    if (
        expired.finished.some((search) =>
            search.principalId === command.principalId && search.searchId === command.searchId
        )
    ) {
        return { ...expired, searchId: command.searchId };
    }
    if (command.action === 'start-event' || command.action === 'start-party') {
        return computeMatchmakingSearch(input, expired, command);
    }
    const current = findSearch(expired.pool, command.principalId);
    if (command.action === 'start') {
        return current === null
            ? computeMatchmakingSearch(input, expired, command)
            : { ...expired, searchId: current.searchId };
    }
    if (
        current === null || current.searchId !== command.searchId ||
        (current.gathering &&
            (command.action !== 'cancel' ||
                (current.sessionId !== command.sessionId && !command.beganInEndedSession)))
    ) {
        return { ...expired, searchId: command.searchId, rejection: 'search-not-current' };
    }
    return command.action === 'cancel'
        ? cancelSearch(expired, current, input.nowEpochMs)
        : confirmSearch({ previous: expired, current, actor: command, now: input.nowEpochMs });
}

function expireSearches(
    pool: MatchmakingPool,
    partySearches: readonly MatchmakingPartySearch[],
    now: number
): MatchmakingTransition {
    const searching: MatchmakingSearch[] = [];
    const proposals: MatchmakingProposal[] = [];
    const finished: MatchmakingFinished[] = [];
    for (const search of pool.searching) {
        if (search.expiresAtEpochMs <= now) {
            finished.push(finishMatchmakingSearch(search, 'search-timeout', now));
        }
        else {
            searching.push(search);
        }
    }
    for (const proposal of pool.proposals) {
        if (proposal.expiresAtEpochMs <= now) {
            finished.push(
                ...proposal.participants.map((player) => finishMatchmakingSearch(player, 'confirmation-timeout', now))
            );
        }
        else {
            proposals.push(proposal);
        }
    }
    return {
        pool: { ...pool, searching, proposals },
        partySearches,
        finished,
        admission: null,
        searchId: null,
        rejection: null
    };
}

function invalidateSearches(
    previous: MatchmakingTransition,
    principalIds: readonly string[],
    now: number
): MatchmakingTransition {
    let result = previous;
    for (const principalId of principalIds) {
        const current = findSearch(result.pool, principalId);
        if (current !== null) {
            result = cancelSearch(result, current, now);
        }
    }
    return { ...result, searchId: null };
}

function cancelSearch(previous: MatchmakingTransition, current: MatchmakingSearch, now: number): MatchmakingTransition {
    const proposal = findProposal(previous.pool, current.searchId);
    const party = previous.partySearches.find((party) => party.searchIds.includes(current.searchId));
    const cancelledIds = new Set(party?.searchIds ?? [current.searchId]);
    const finished = proposal === null
        ? previous.pool.searching.filter((search) => cancelledIds.has(search.searchId)).map((search) =>
            finishMatchmakingSearch(search, 'cancelled', now)
        )
        : proposal.participants.map((player) => finishMatchmakingSearch(player, 'declined', now));
    return {
        ...previous,
        searchId: current.searchId,
        pool: {
            ...previous.pool,
            searching: previous.pool.searching.filter((search) => !cancelledIds.has(search.searchId)),
            proposals: previous.pool.proposals.filter((candidate) => candidate !== proposal)
        },
        finished: [...previous.finished, ...finished]
    };
}

function confirmSearch(input: ConfirmSearchInput): MatchmakingTransition {
    const { previous, current, actor, now } = input;
    const proposal = findProposal(previous.pool, current.searchId);
    if (proposal === null) {
        return { ...previous, searchId: current.searchId, rejection: 'search-not-current' };
    }
    const confirmed: MatchmakingProposal = {
        ...proposal,
        participants: proposal.participants.map((player) =>
            player.searchId === current.searchId
                ? {
                    ...player,
                    sessionId: actor.sessionId,
                    sessionIssuedAtEpochMs: actor.sessionIssuedAtEpochMs,
                    sessionExpiresAtEpochMs: actor.sessionExpiresAtEpochMs,
                    confirmedAtEpochMs: player.confirmedAtEpochMs ?? now
                }
                : player
        )
    };
    const next = { ...previous, searchId: current.searchId };
    if (confirmed.participants.every((player) => player.confirmedAtEpochMs !== null)) {
        return { ...finishMatchmakingProposal(next, confirmed, now), admission: confirmed };
    }
    return {
        ...next,
        pool: {
            ...previous.pool,
            proposals: previous.pool.proposals.map((candidate) => candidate === proposal ? confirmed : candidate)
        }
    };
}

/** Both cohort admission and a guest invitation handoff settle the same private tickets. */
export function finishMatchmakingProposal(
    previous: MatchmakingTransition,
    proposal: MatchmakingProposal,
    now: number
): MatchmakingTransition {
    const first = proposal.participants[0]!;
    return {
        ...previous,
        pool: {
            ...previous.pool,
            proposals: previous.pool.proposals.filter((candidate) =>
                candidate.participants[0]!.searchId !== first.searchId
            )
        },
        finished: [
            ...previous.finished,
            ...proposal.participants.map((player) => ({
                ...finishMatchmakingSearch(player, 'matched', now),
                roomRef: proposal.roomRef,
                leaderPrincipalId: proposal.leaderPrincipalId
            }))
        ]
    };
}

function findSearch(pool: MatchmakingPool, principalId: string): MatchmakingSearch | null {
    return activeMatchmakingSearches(pool).find((search) => search.principalId === principalId) ?? null;
}

function findProposal(pool: MatchmakingPool, searchId: string): MatchmakingProposal | null {
    return pool.proposals.find((proposal) => proposal.participants.some((player) => player.searchId === searchId)) ??
        null;
}
