import type { GroupRef } from '@shared/api/group-types.ts';
import { sameEventMatchFormat, type EventMatchFormat } from '@shared/api/matchmaking/event-match.ts';
import type { MatchmakingPolicy } from '@shared/api/matchmaking/matchmaking-policy.ts';
import type { MatchmakingEndedReason } from '@shared/api/matchmaking/matchmaking-snapshot.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import type { MatchmakingPartySearch, MatchmakingPartyStart } from './matchmaking-party-search.ts';

export interface MatchmakingActor {
    readonly principalId: string;
    readonly sessionId: string;
    readonly sessionIssuedAtEpochMs: number;
    readonly sessionExpiresAtEpochMs: number;
}

export interface MatchmakingGathering extends EventMatchFormat {
    readonly groupId: string;
    readonly rosterRevision: string;
    readonly size: number;
    readonly validBeforeEpochMs: number;
}

export interface MatchmakingUnit {
    readonly searches: readonly MatchmakingSearch[];
    readonly format: 'seats' | 'opponents' | 'event';
}

interface MatchmakingTicket extends MatchmakingActor {
    readonly searchId: string;
    readonly createdAtEpochMs: number;
    readonly expiresAtEpochMs: number;
}

export interface MatchmakingSearch extends MatchmakingTicket {
    readonly gathering?: MatchmakingGathering;
}

export interface MatchmakingParticipant extends MatchmakingSearch {
    readonly confirmedAtEpochMs: number | null;
}

export interface MatchmakingProposal {
    readonly roomRef: GroupRef;
    readonly leaderPrincipalId: string;
    readonly createdAtEpochMs: number;
    readonly expiresAtEpochMs: number;
    readonly participants: readonly MatchmakingParticipant[];
}

export interface MatchmakingPool {
    readonly scope: StateScope;
    readonly searching: readonly MatchmakingSearch[];
    readonly proposals: readonly MatchmakingProposal[];
}

export interface MatchmakingFinished extends MatchmakingTicket {
    readonly completedAtEpochMs: number;
    readonly reason: MatchmakingEndedReason | 'matched';
    readonly roomRef: GroupRef | null;
    readonly leaderPrincipalId: string | null;
}

export type MatchmakingSearchIntent =
    & MatchmakingActor
    & Readonly<{ searchId: string; capturedAtEpochMs: number; }>
    & (
        | Readonly<{ action: 'start-event'; gathering: MatchmakingGathering; }>
        | Readonly<{ action: 'start-party'; party: MatchmakingPartyStart; opponents?: true; }>
        | Readonly<{ action: 'start' | 'confirm'; }>
        | Readonly<{
            action: 'cancel';
            /** Another session of the account cancels the search of a gathering only once the one that began it ended. */
            beganInEndedSession: boolean;
        }>
    );

export type MatchmakingIntent = Readonly<{ action: 'expire'; }> | MatchmakingSearchIntent;

export interface MatchmakingInput {
    readonly partySearches: readonly MatchmakingPartySearch[];
    readonly pool: MatchmakingPool;
    readonly policy: MatchmakingPolicy;
    readonly nowEpochMs: number;
    readonly command: MatchmakingIntent;
}

export interface MatchmakingTransition {
    /** A delayed command can expire a whole unit before it appears in either pool snapshot. */
    readonly expiredArrival?: MatchmakingUnit;
    readonly partySearches: readonly MatchmakingPartySearch[];
    readonly pool: MatchmakingPool;
    readonly finished: readonly MatchmakingFinished[];
    readonly admission: MatchmakingProposal | null;
    readonly searchId: string | null;
    readonly rejection: 'search-not-current' | 'search-capacity' | 'opponents-unavailable' | null;
}

export interface MatchmakingInvalidationInput {
    readonly pool: MatchmakingPool;
    readonly partySearches: readonly MatchmakingPartySearch[];
    readonly nowEpochMs: number;
    readonly principalIds: readonly string[];
}

export function finishMatchmakingSearch(
    search: MatchmakingSearch,
    reason: MatchmakingFinished['reason'],
    now: number
): MatchmakingFinished {
    return {
        searchId: search.searchId,
        principalId: search.principalId,
        sessionId: search.sessionId,
        sessionIssuedAtEpochMs: search.sessionIssuedAtEpochMs,
        sessionExpiresAtEpochMs: search.sessionExpiresAtEpochMs,
        createdAtEpochMs: search.createdAtEpochMs,
        expiresAtEpochMs: search.expiresAtEpochMs,
        completedAtEpochMs: now,
        reason,
        roomRef: null,
        leaderPrincipalId: null
    };
}

export function activeMatchmakingSearches(pool: MatchmakingPool): readonly MatchmakingSearch[] {
    return [...pool.searching, ...pool.proposals.flatMap((proposal) => proposal.participants)];
}

export function compareMatchmakingSearches(left: MatchmakingSearch, right: MatchmakingSearch): number {
    return left.createdAtEpochMs - right.createdAtEpochMs ||
        (left.searchId < right.searchId ? -1 : left.searchId > right.searchId ? 1 : 0);
}

export function canMatchGatherings(left: MatchmakingGathering, right: MatchmakingGathering): boolean {
    return left.groupId !== right.groupId && left.size + right.size <= left.capacity &&
        sameEventMatchFormat(left, right);
}

export function gatheringDeadline(search: Pick<MatchmakingSearch, 'sessionExpiresAtEpochMs' | 'gathering'>): number {
    return search.gathering
        ? Math.min(search.sessionExpiresAtEpochMs, search.gathering.validBeforeEpochMs)
        : Number.POSITIVE_INFINITY;
}

/** Guest authority covers the arriving party and its first eligible opponent only. */
export function selectOpposingParties<T>(
    ordered: readonly T[],
    compatible: (earlier: T, later: T) => boolean,
    required?: T
): readonly [T, T] | undefined {
    if (required !== undefined && !ordered.includes(required)) {
        return undefined;
    }
    for (const [index, earlier] of ordered.entries()) {
        if (required !== undefined && earlier !== required) {
            if (compatible(earlier, required)) {
                return [earlier, required];
            }
            continue;
        }
        for (let next = index + 1; next < ordered.length; next++) {
            const later = ordered[next]!;
            if (compatible(earlier, later)) {
                return [earlier, later];
            }
        }
        if (required !== undefined) {
            break;
        }
    }
    return undefined;
}

/** Pick the earliest whole units that can fill the match; an oversized remainder never splits a party. */
export function selectWholeCohort(units: readonly MatchmakingUnit[], capacity: number): readonly MatchmakingUnit[] {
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
