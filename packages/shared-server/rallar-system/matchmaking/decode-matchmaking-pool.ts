import {
    requireEpoch,
    requireExactKeys,
    requireExactOptionalKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import { decodeEventMatchFormat, decodeGatheringRevision } from '@shared/api/matchmaking/event-match.ts';
import { decodeSearchId } from '@shared/api/matchmaking/matchmaking-request.ts';
import { assertValidRallarRouteId } from '@shared/api/rallar-validation.ts';
import { decodeStateScope, type StateScope } from '@shared/api/state-types.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';

import {
    activeMatchmakingSearches,
    canMatchGatherings,
    compareMatchmakingSearches,
    gatheringDeadline,
    type MatchmakingGathering,
    type MatchmakingParticipant,
    type MatchmakingPool,
    type MatchmakingProposal,
    type MatchmakingSearch
} from './matchmaking-pool.ts';

const SEARCH_FIELDS = [
    'searchId',
    'principalId',
    'sessionId',
    'sessionIssuedAtEpochMs',
    'sessionExpiresAtEpochMs',
    'createdAtEpochMs',
    'expiresAtEpochMs'
];

export function decodeMatchmakingPool(value: unknown, expectedScope: StateScope): MatchmakingPool {
    const pool = requireRecord(value, 'Matchmaking pool');
    requireExactKeys(pool, ['scope', 'searching', 'proposals'], 'Matchmaking pool');
    const scope = decodeStateScope(pool.scope);
    if (scope.applicationId !== expectedScope.applicationId || scope.workspaceId !== expectedScope.workspaceId) {
        throw new TypeError('Matchmaking pool scope differs from its storage identity');
    }
    if (!Array.isArray(pool.searching) || !Array.isArray(pool.proposals)) {
        throw new TypeError('Matchmaking pool requires searching and proposal arrays');
    }
    const searching = pool.searching.map(decodeSearch);
    const proposals = pool.proposals.map(decodeProposal);
    if (
        proposals.some((proposal) =>
            proposal.roomRef.applicationId !== expectedScope.applicationId ||
            proposal.roomRef.workspaceId !== expectedScope.workspaceId
        )
    ) {
        throw new TypeError('Matchmaking destination scope differs from its pool');
    }
    const all = activeMatchmakingSearches({ scope, searching, proposals });
    const sources = all.flatMap((search) => search.gathering ? [search.gathering.groupId] : []);
    if (
        new Set(sources).size !== sources.length ||
        all.length > 1024 || new Set(all.map((search) => search.principalId)).size !== all.length ||
        new Set(all.map((search) => search.searchId)).size !== all.length
    ) {
        throw new TypeError('Matchmaking pool contains duplicate identities or exceeds its bound');
    }
    return { scope, searching, proposals };
}

function decodeSearch(value: unknown): MatchmakingSearch {
    const search = requireRecord(value, 'Matchmaking search');
    requireExactOptionalKeys({
        value: search,
        required: SEARCH_FIELDS,
        optional: ['gathering'],
        label: 'Matchmaking search'
    });
    requireString(search.principalId, 'Searching principal');
    requireString(search.sessionId, 'Searching session');
    requireEpoch(search.sessionIssuedAtEpochMs, 'Search session issuance');
    requireEpoch(search.sessionExpiresAtEpochMs, 'Search session expiry');
    if (search.sessionExpiresAtEpochMs <= search.sessionIssuedAtEpochMs) {
        throw new TypeError('Search session lifetime is invalid');
    }
    requireEpoch(search.createdAtEpochMs, 'Search creation time');
    requireEpoch(search.expiresAtEpochMs, 'Search deadline');
    if (search.expiresAtEpochMs <= search.createdAtEpochMs) {
        throw new TypeError('Matchmaking search lifetime is invalid');
    }
    const decoded: MatchmakingSearch = {
        searchId: decodeSearchId(search.searchId),
        principalId: search.principalId,
        sessionId: search.sessionId,
        sessionIssuedAtEpochMs: search.sessionIssuedAtEpochMs,
        sessionExpiresAtEpochMs: search.sessionExpiresAtEpochMs,
        createdAtEpochMs: search.createdAtEpochMs,
        expiresAtEpochMs: search.expiresAtEpochMs,
        ...('gathering' in search && { gathering: decodeGathering(search.gathering) })
    };
    if (decoded.expiresAtEpochMs > gatheringDeadline(decoded)) {
        throw new TypeError('Gathering search outlives its authority');
    }
    return decoded;
}

function decodeGathering(value: unknown): MatchmakingGathering {
    const { groupId, rosterRevision, size, validBeforeEpochMs, ...fields } = requireRecord(
        value,
        'Matchmaking gathering'
    );
    const format = decodeEventMatchFormat(fields);
    requireEpoch(validBeforeEpochMs, 'Gathering authority deadline');
    requirePositiveInteger(size, 'Gathering size');
    if (size >= format.capacity) {
        throw new TypeError('Gathering leaves no room for an opponent');
    }
    return {
        ...format,
        groupId: assertValidRallarRouteId(groupId),
        rosterRevision: decodeGatheringRevision(rosterRevision),
        size,
        validBeforeEpochMs
    };
}

function decodeParticipant(value: unknown): MatchmakingParticipant {
    const participant = requireRecord(value, 'Matchmaking participant');
    if (participant.confirmedAtEpochMs !== null) {
        requireEpoch(participant.confirmedAtEpochMs, 'Confirmation time');
    }
    const { confirmedAtEpochMs, ...search } = participant;
    return { ...decodeSearch(search), confirmedAtEpochMs };
}

function decodeProposal(value: unknown): MatchmakingProposal {
    const proposal = requireRecord(value, 'Matchmaking proposal');
    requireExactKeys(proposal, [
        'roomRef',
        'leaderPrincipalId',
        'createdAtEpochMs',
        'expiresAtEpochMs',
        'participants'
    ], 'Matchmaking proposal');
    requireString(proposal.leaderPrincipalId, 'Matchmaking leader');
    requireEpoch(proposal.createdAtEpochMs, 'Proposal creation time');
    requireEpoch(proposal.expiresAtEpochMs, 'Proposal deadline');
    const { createdAtEpochMs, expiresAtEpochMs } = proposal;
    if (
        !Array.isArray(proposal.participants) || proposal.participants.length < 2 || proposal.participants.length > 16
    ) {
        throw new TypeError('Matchmaking proposal requires between two and sixteen participants');
    }
    const participants = proposal.participants.map(decodeParticipant);
    const decoded: MatchmakingProposal = {
        roomRef: decodeExactGroupRef(proposal.roomRef, 'Matchmaking destination'),
        leaderPrincipalId: proposal.leaderPrincipalId,
        createdAtEpochMs,
        expiresAtEpochMs,
        participants
    };
    assertProposalCohort(decoded);
    return decoded;
}

function assertProposalCohort(proposal: MatchmakingProposal): void {
    const { participants, createdAtEpochMs, expiresAtEpochMs } = proposal;
    const first = participants[0]!;
    if (
        expiresAtEpochMs <= createdAtEpochMs ||
        first.principalId !== proposal.leaderPrincipalId || proposal.roomRef.groupId !== `match-${first.searchId}` ||
        participants.some((player) =>
            player.createdAtEpochMs > createdAtEpochMs || player.expiresAtEpochMs <= createdAtEpochMs
        )
    ) {
        throw new TypeError('Matchmaking proposal identity or lifetime differs from its cohort');
    }
    if (participants.some((player) => player.gathering)) {
        const other = participants[1]!;
        if (
            participants.length !== 2 || !first.gathering || !other.gathering ||
            !canMatchGatherings(first.gathering, other.gathering) || compareMatchmakingSearches(first, other) > 0 ||
            participants.some((player) =>
                player.confirmedAtEpochMs !== null || expiresAtEpochMs > gatheringDeadline(player)
            )
        ) {
            throw new TypeError('Invalid opposition, host or lifetime in a gathering proposal');
        }
        return;
    }
    if (
        participants.some((player) =>
            player.confirmedAtEpochMs !== null &&
            (player.confirmedAtEpochMs < createdAtEpochMs ||
                player.confirmedAtEpochMs >= expiresAtEpochMs)
        )
    ) {
        throw new TypeError('Matchmaking confirmation is outside its proposal window');
    }
}
