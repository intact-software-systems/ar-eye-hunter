import {
    describe,
    expect,
    it
} from 'vitest';

import { computeMatchmakingPublication } from '@shared-server/rallar-system/matchmaking/compute-matchmaking-publication.ts';
import { computeMatchmaking, computeMatchmakingInvalidation } from '@shared-server/rallar-system/matchmaking/compute-matchmaking.ts';
import type { MatchmakingInput, MatchmakingTransition } from '@shared-server/rallar-system/matchmaking/matchmaking-pool.ts';
import { recordMatchmakingOutcomes } from '@shared-server/rallar-system/matchmaking/record-matchmaking-outcomes.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import { decodePersistedALMessageRow } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { decodeViewInvalidationMessage } from '@shared/api/views/view-invalidation.ts';

const scope = { applicationId: 'game', workspaceId: 'default' };
const policy = { players: 4, searchTimeoutMs: 120000, confirmationTimeoutMs: 30000, maxSearching: 256 };
const opposingPolicy = { ...policy, opposingPartySizes: [2, 3] };

interface PartySearch {
    readonly partyId: string;
    readonly principals: readonly string[];
    readonly opponents?: true;
}

function actor(principalId: string) {
    return { principalId, sessionId: `session-${principalId}`, sessionIssuedAtEpochMs: 1, sessionExpiresAtEpochMs: 1_000_000 };
}

function initial(): MatchmakingInput {
    return { pool: { scope, searching: [], proposals: [] }, partySearches: [], policy, nowEpochMs: 1000, command: { action: 'expire' } };
}

function after(transition: MatchmakingTransition): MatchmakingInput {
    return { ...initial(), pool: transition.pool, partySearches: transition.partySearches };
}

function startParty(input: MatchmakingInput, { partyId, principals, opponents }: PartySearch) {
    const leader = principals[0]!;
    return computeMatchmaking({
        ...input,
        command: {
            ...actor(leader),
            action: 'start-party',
            ...(opponents ? { opponents } : {}),
            searchId: `search-${partyId}`,
            capturedAtEpochMs: input.nowEpochMs,
            party: { ref: { ...scope, partyId }, rosterRevision: 2, leaderPrincipalId: leader, members: principals.map(actor) }
        }
    });
}

function startSolo(input: MatchmakingInput, principalId: string) {
    return computeMatchmaking({
        ...input,
        command: {
            ...actor(principalId),
            action: 'start',
            searchId: `search-${principalId}`,
            capturedAtEpochMs: input.nowEpochMs
        }
    });
}

describe('indivisible party matchmaking', () => {
    it('notifies the leader and every member when a party starts searching', () => {
        const before = initial();
        const transition = startParty(before, { partyId: 'friends', principals: ['alice', 'bob'] });
        const publication = computeMatchmakingPublication({
            before: before.pool,
            previousRevision: 0,
            transition,
            publication: { serviceId: 'api', traceId: 'search', createdAtEpochMs: 1000, retentionMs: 60000 }
        });
        const notices = publication.outbox.map((row) => decodeViewInvalidationMessage(decodePersistedALMessageRow(row.entry)));
        expect(notices).toMatchObject([
            { resource: 'matchmaking', scope, principalId: 'alice' },
            { resource: 'matchmaking', scope, principalId: 'bob' }
        ]);
    });

    it('counts one wait per side and one expiry per proposal even when the timer runs late', () => {
        const waiting = startParty({ ...initial(), policy: opposingPolicy }, {
            partyId: 'first',
            principals: ['a', 'b'],
            opponents: true
        });
        const paired = startParty({ ...after(waiting), policy: opposingPolicy, nowEpochMs: 1250 }, {
            partyId: 'second',
            principals: ['c', 'd'],
            opponents: true
        });
        const expired = computeMatchmaking({ ...after(paired), nowEpochMs: 40000 });
        const events: RallarTimingEvent[] = [];
        recordMatchmakingOutcomes((event) => events.push(event), waiting, paired);
        recordMatchmakingOutcomes((event) => events.push(event), paired, expired);
        expect(events).toMatchObject([
            { operation: 'wait', durationMs: 250, details: { format: 'opponents' } },
            { operation: 'wait', durationMs: 0, details: { format: 'opponents' } },
            { operation: 'confirmation-timeout', durationMs: 30000, details: { format: 'opponents' } }
        ]);
    });

    it('keeps the two requested formats separate and matches equal whole sides in search order', () => {
        const three = startParty({ ...initial(), policy: opposingPolicy }, { partyId: 'three', principals: ['a', 'b', 'c'], opponents: true });
        const first = startParty({ ...after(three), policy: opposingPolicy }, { partyId: 'zeta', principals: ['d', 'e'], opponents: true });
        const single = startSolo({ ...after(first), policy: opposingPolicy }, 'f');
        const solos = startSolo({ ...after(single), policy: opposingPolicy }, 'g');
        expect(solos.pool.proposals).toEqual([]);

        const ordinary = startParty({ ...after(solos), policy: opposingPolicy }, { partyId: 'fill', principals: ['h', 'i'] });
        expect(ordinary.pool.proposals).toHaveLength(1);
        expect(ordinary.pool.proposals[0]?.participants.map((player) => player.principalId).sort()).toEqual(['f', 'g', 'h', 'i']);

        const pairs = startParty({ ...after(ordinary), policy: opposingPolicy }, { partyId: 'alpha', principals: ['j', 'k'], opponents: true });
        expect(pairs.pool.proposals).toHaveLength(2);
        expect(pairs.pool.proposals[1]?.participants.map((player) => player.principalId).sort()).toEqual(['d', 'e', 'j', 'k']);
        expect(pairs.pool.proposals[1]?.leaderPrincipalId).toBe('j');
        expect(pairs.pool.searching.map((player) => player.principalId)).toEqual(['a', 'b', 'c']);

        const trios = startParty({ ...after(pairs), policy: opposingPolicy, nowEpochMs: 1001 }, {
            partyId: 'another',
            principals: ['l', 'm', 'n'],
            opponents: true
        });
        expect(trios.pool.proposals).toHaveLength(3);
        expect(trios.pool.proposals[2]?.participants.map((player) => player.principalId).sort()).toEqual(['a', 'b', 'c', 'l', 'm', 'n']);
        expect(trios.pool.proposals[2]?.leaderPrincipalId).toBe('a');
        expect(trios.pool.searching).toEqual([]);
    });

    it('refuses an ineligible roster without consuming capacity or silently switching to seat filling', () => {
        for (const principals of [['alice'], ['alice', 'bob', 'carol', 'dan']]) {
            const refused = startParty({ ...initial(), policy: opposingPolicy }, { partyId: 'ineligible', principals, opponents: true });
            expect(refused.rejection).toBe('opponents-unavailable');
            expect(refused.pool).toEqual(initial().pool);
            expect(refused.partySearches).toEqual([]);
        }
    });

    it('keeps an existing opponent search out of ordinary matches when a format is disabled', () => {
        const pending = startParty({ ...initial(), policy: opposingPolicy }, { partyId: 'first', principals: ['a', 'b'], opponents: true });
        const refused = startParty(after(pending), { partyId: 'second', principals: ['c', 'd'], opponents: true });
        expect(refused.rejection).toBe('opponents-unavailable');
        expect(refused.pool).toEqual(pending.pool);
        const fill = startParty(after(refused), { partyId: 'other', principals: ['c', 'd'] });
        expect(fill.pool.proposals).toEqual([]);
        expect(fill.pool.searching).toHaveLength(4);
    });

    it('rejects a stored proposal with only one opposing party even when both rosters fit', () => {
        const waiting = startParty(initial(), { partyId: 'first', principals: ['a', 'b'] });
        const proposal = startParty(after(waiting), { partyId: 'second', principals: ['c', 'd'] });
        const [first, second] = proposal.partySearches;
        expect(() =>
            computeMatchmaking({
                ...after(proposal),
                policy: opposingPolicy,
                partySearches: [{ ...first!, opponents: true }, second!]
            })
        ).toThrow();
    });

    it('fills a two-person party with solo players and requires every account confirmation', () => {
        const party = startParty(initial(), { partyId: 'friends', principals: ['alice', 'bob'] });
        expect(party.rejection).toBeNull();
        expect(party.pool.searching.map((search) => search.principalId)).toEqual(['alice', 'bob']);
        const charlie = startSolo({ ...after(party), nowEpochMs: 1001 }, 'charlie');
        const formed = startSolo({ ...after(charlie), nowEpochMs: 1002 }, 'dan');
        expect(formed.pool.searching).toEqual([]);
        expect(formed.pool.proposals).toHaveLength(1);
        const proposal = formed.pool.proposals[0]!;
        expect(proposal.participants.map((player) => player.principalId).sort()).toEqual(['alice', 'bob', 'charlie', 'dan']);
        expect(proposal.leaderPrincipalId).toBe('alice');
        let current = formed;
        for (const [index, player] of proposal.participants.entries()) {
            current = computeMatchmaking({
                ...after(current),
                nowEpochMs: 1003,
                command: { ...actor(player.principalId), action: 'confirm', searchId: player.searchId, capturedAtEpochMs: 1001 }
            });
            expect(current.admission !== null).toBe(index === 3);
        }
        expect(current.finished.map((search) => search.principalId).sort()).toEqual(['alice', 'bob', 'charlie', 'dan']);
        expect(current.partySearches).toEqual([]);
    });

    it('sends a full party directly to confirmation and never splits a party that cannot fit', () => {
        const full = startParty({ ...initial(), policy: { ...policy, players: 2 } }, { partyId: 'full', principals: ['alice', 'bob'] });
        expect(full.pool.proposals).toHaveLength(1);
        expect(full.pool.searching).toEqual([]);
        const three = startParty(initial(), { partyId: 'three', principals: ['a', 'b', 'c'] });
        const two = startParty({ ...after(three), nowEpochMs: 1001 }, { partyId: 'two', principals: ['d', 'e'] });
        expect(two.pool.proposals).toHaveLength(0);
        const anotherTwo = startParty({ ...after(two), nowEpochMs: 1002 }, { partyId: 'another-two', principals: ['f', 'g'] });
        expect(anotherTwo.pool.proposals[0]?.participants.map((player) => player.principalId).sort()).toEqual(['d', 'e', 'f', 'g']);
        expect(anotherTwo.pool.searching.map((search) => search.principalId).sort()).toEqual(['a', 'b', 'c']);
    });

    it('cancels the whole waiting party and times out all its accounts at the exact deadline', () => {
        const waiting = startParty(initial(), { partyId: 'friends', principals: ['alice', 'bob'] });
        const bob = waiting.pool.searching.find((search) => search.principalId === 'bob')!;
        const cancelled = computeMatchmaking({
            ...after(waiting),
            command: { ...actor('bob'), action: 'cancel', searchId: bob.searchId, capturedAtEpochMs: 1001, beganInEndedSession: false }
        });
        expect(cancelled.pool.searching).toEqual([]);
        expect(cancelled.finished.map((search) => search.principalId).sort()).toEqual(['alice', 'bob']);
        expect(cancelled.finished.every((search) => search.reason === 'cancelled')).toBe(true);
        expect(cancelled.partySearches).toEqual([]);
        const expired = computeMatchmaking({ ...after(waiting), nowEpochMs: 121000, command: { action: 'expire' } });
        expect(expired.finished).toHaveLength(2);
        expect(expired.pool.searching).toEqual([]);
        expect(expired.partySearches).toEqual([]);
    });

    it('never reuses the expired search identity for a second generation in the same attempt', () => {
        const party = { partyId: 'friends', principals: ['alice', 'bob'], opponents: true as const };
        const waiting = startParty({ ...initial(), policy: opposingPolicy }, party);
        const duplicate = startParty({ ...after(waiting), policy: opposingPolicy, nowEpochMs: 121000 }, party);
        expect(duplicate.finished).toHaveLength(2);
        expect(duplicate.pool.searching).toEqual([]);
        expect(duplicate.partySearches).toEqual([]);
    });

    it('starts a replacement party search while expiring the old search in the same attempt', () => {
        const waiting = startParty(initial(), { partyId: 'friends', principals: ['alice', 'bob'] });
        const replacement = computeMatchmaking({
            ...after(waiting),
            nowEpochMs: 121000,
            command: {
                ...actor('alice'),
                action: 'start-party',
                searchId: 'new-search',
                capturedAtEpochMs: 121000,
                party: { ref: { ...scope, partyId: 'friends' }, rosterRevision: 2, leaderPrincipalId: 'alice', members: [actor('alice'), actor('bob')] }
            }
        });
        expect(replacement.rejection).toBeNull();
        expect(replacement.finished).toHaveLength(2);
        expect(replacement.pool.searching).toHaveLength(2);
        expect(replacement.partySearches).toHaveLength(1);
        expect(replacement.partySearches[0]?.searchIds).toContain('new-search');
    });

    it('invalidates the full proposed match when a party roster changes and rejects stale confirmation', () => {
        const party = startParty(initial(), { partyId: 'friends', principals: ['alice', 'bob'] });
        const formed = startSolo(after(startSolo(after(party), 'charlie')), 'dan');
        const cancelled = computeMatchmakingInvalidation({ pool: formed.pool, partySearches: formed.partySearches, nowEpochMs: 1001, principalIds: ['bob'] });
        expect(cancelled.pool.proposals).toEqual([]);
        expect(cancelled.finished).toHaveLength(4);
        expect(cancelled.partySearches).toEqual([]);
        const stale = computeMatchmaking({
            ...after(cancelled),
            command: { ...actor('alice'), action: 'confirm', searchId: 'search-friends', capturedAtEpochMs: 1001 }
        });
        expect(stale.admission).toBeNull();
        expect(stale.rejection).toBe('search-not-current');
    });

    it('validates complete party bindings before considering expired searches', () => {
        const waiting = startParty(initial(), { partyId: 'friends', principals: ['alice', 'bob'] });
        const binding = waiting.partySearches[0]!;
        for (
            const corrupted of [
                { ...binding, ref: { ...binding.ref, workspaceId: 'foreign' } },
                { ...binding, searchIds: ['missing'] },
                { ...binding, searchIds: [binding.searchIds[0]!, binding.searchIds[0]!] },
                { ...binding, leaderPrincipalId: 'mallory' }
            ]
        ) {
            expect(() => computeMatchmaking({ ...after(waiting), partySearches: [corrupted], nowEpochMs: 200000, command: { action: 'expire' } })).toThrow();
        }
        const searching = waiting.pool.searching.map((search) =>
            search.principalId === 'bob'
                ? { ...search, expiresAtEpochMs: search.expiresAtEpochMs + 1 }
                : search
        );
        expect(() => computeMatchmaking({ ...after(waiting), pool: { ...waiting.pool, searching }, nowEpochMs: 200000, command: { action: 'expire' } }))
            .toThrow(/lifetimes/);
    });

    it('refuses the complete party if a member already searches or the queue cannot hold everyone', () => {
        const solo = startSolo(initial(), 'bob');
        const conflicted = startParty(after(solo), { partyId: 'friends', principals: ['alice', 'bob'] });
        expect(conflicted.rejection).toBe('search-not-current');
        expect(conflicted.pool).toEqual(solo.pool);
        let crowded = initial();
        for (let index = 0; index < 15; index++) {
            crowded = after(startSolo({ ...crowded, policy: { ...policy, players: 16, maxSearching: 16 } }, `solo-${index}`));
        }
        const full = { ...crowded, policy: { ...opposingPolicy, players: 16, maxSearching: 16 } };
        const party = { partyId: 'friends', principals: ['alice', 'bob'] };
        for (const search of [party, { ...party, opponents: true as const }]) {
            const overflow = startParty(full, search);
            expect(overflow.rejection).toBe('search-capacity');
            expect(overflow.pool.searching).toHaveLength(15);
        }
    });
});
