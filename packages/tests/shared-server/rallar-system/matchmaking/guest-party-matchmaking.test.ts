import { describe, expect, it } from 'vitest';

import { computeMatchmaking } from '@shared-server/rallar-system/matchmaking/compute-matchmaking.ts';
import { decodeMatchmakingPool } from '@shared-server/rallar-system/matchmaking/decode-matchmaking-pool.ts';
import { finishMatchmakingSearch } from '@shared-server/rallar-system/matchmaking/matchmaking-pool.ts';
import type {
    MatchmakingGathering,
    MatchmakingPool,
    MatchmakingSearchIntent,
    MatchmakingTransition
} from '@shared-server/rallar-system/matchmaking/matchmaking-pool.ts';
import { recordMatchmakingOutcomes } from '@shared-server/rallar-system/matchmaking/record-matchmaking-outcomes.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';

const scope = { applicationId: 'games', workspaceId: 'default' };
const empty: MatchmakingPool = { scope, searching: [], proposals: [] };
const format = { activity: 'games', capacity: 6, courtCapacities: [2, 2] };
const policy = {
    players: 2,
    searchTimeoutMs: 10000,
    confirmationTimeoutMs: 5000,
    maxSearching: 16,
    eventFormats: [format, { ...format, activity: 'sports' }]
};

function actor(name: string, at: number) {
    return {
        principalId: name,
        sessionId: `session-${name}`,
        searchId: `search-${name}`,
        sessionIssuedAtEpochMs: 100,
        sessionExpiresAtEpochMs: 100000,
        capturedAtEpochMs: at
    };
}

function startEvent(name: string, at: number, input: Partial<MatchmakingGathering> = {}) {
    return {
        ...actor(name, at),
        action: 'start-event' as const,
        gathering: {
            ...format,
            groupId: `group-${name}`,
            rosterRevision: 'a'.repeat(64),
            size: 3,
            validBeforeEpochMs: 50000,
            ...input
        }
    };
}

function change(pool: MatchmakingPool, command: MatchmakingSearchIntent): MatchmakingTransition {
    return computeMatchmaking({ pool, command, policy, partySearches: [], nowEpochMs: command.capturedAtEpochMs });
}

describe('guest parties in the scoped matchmaking pool', () => {
    it('reports hosting separately while the other manager has yet to accept', () => {
        const waiting = change(empty, startEvent('host', 1000));
        const paired = change(waiting.pool, startEvent('guest', 1150));
        const proposal = paired.pool.proposals[0]!;
        const events: RallarTimingEvent[] = [];
        recordMatchmakingOutcomes((event) => events.push(event), waiting, paired);
        recordMatchmakingOutcomes((event) => events.push(event), paired, {
            ...paired,
            pool: empty,
            finished: proposal.participants.map((player) => ({
                ...finishMatchmakingSearch(player, 'matched', 1400),
                roomRef: proposal.roomRef,
                leaderPrincipalId: proposal.leaderPrincipalId
            }))
        });
        const timing = {
            type: 'rallar.timing',
            component: 'matchmaking-outcome',
            details: { format: 'event' },
            status: 'ok',
            atEpochMs: expect.any(Number)
        };
        expect(events).toEqual([
            { ...timing, operation: 'wait', durationMs: 150 },
            { ...timing, operation: 'wait', durationMs: 0 },
            { ...timing, operation: 'hosted', durationMs: 250 }
        ]);
    });

    it.each(['event', 'seats'] as const)('counts both expirations when a delayed %s search reuses a leader’s ID', (format) => {
        const waiting = change(empty, { ...actor('alice', 1000), action: 'start' });
        const paired = change(waiting.pool, { ...actor('bob', 1100), action: 'start' });
        const arrival = format === 'event' ? startEvent('carol', 1200) : { ...actor('carol', 1200), action: 'start' as const };
        const expired = computeMatchmaking({
            pool: paired.pool,
            partySearches: [],
            policy,
            command: { ...arrival, searchId: 'search-alice' },
            nowEpochMs: 11200
        });
        const events: RallarTimingEvent[] = [];
        recordMatchmakingOutcomes((event) => events.push(event), paired, expired);
        expect(events).toHaveLength(2);
        expect(events).toEqual(expect.arrayContaining([
            expect.objectContaining({ operation: 'search-timeout', durationMs: 10000, details: { format } }),
            expect.objectContaining({ operation: 'confirmation-timeout', durationMs: 5000, details: { format: 'seats' } })
        ]));
    });

    it('hosts with the oldest compatible source, preserving incompatible searches and ordinary seat filling', () => {
        let pool = change(empty, startEvent('large', 1000, { size: 5 })).pool;
        pool = change(pool, startEvent('other-activity', 1100, { activity: 'sports' })).pool;
        for (
            const [index, previous] of [
                { ...format, courtCapacities: [2] },
                { ...format, capacity: 8 }
            ].entries()
        ) {
            const nowEpochMs = 1200 + index;
            pool = computeMatchmaking({
                policy: { ...policy, eventFormats: [previous] },
                partySearches: [],
                pool,
                nowEpochMs,
                command: startEvent(`previous-${index}`, nowEpochMs, previous)
            }).pool;
        }
        pool = change(pool, { ...actor('solo', 1400), action: 'start' }).pool;
        pool = change(pool, startEvent('host', 1500)).pool;
        expect(pool.proposals).toEqual([]);

        const match = change(pool, startEvent('guest', 1600, { size: 2 }));
        expect(match.admission).toBeNull();
        expect(match.pool.proposals).toMatchObject([{
            leaderPrincipalId: 'host',
            expiresAtEpochMs: 6600,
            participants: [
                { principalId: 'host', gathering: { size: 3 }, confirmedAtEpochMs: null },
                { principalId: 'guest', gathering: { size: 2 }, confirmedAtEpochMs: null }
            ]
        }]);
        expect(match.pool.searching.map((search) => search.principalId)).toEqual([
            'large',
            'other-activity',
            'previous-0',
            'previous-1',
            'solo'
        ]);
        const ordinary = change(match.pool, { ...actor('other-solo', 1700), action: 'start' });
        expect(ordinary.pool.proposals[1]?.participants.map((player) => player.principalId)).toEqual(['solo', 'other-solo']);
    });

    it('rejects unconfigured or full parties and a second search from the same room', () => {
        for (const input of [{ size: 6 }, { activity: 'secret' }]) {
            expect(change(empty, startEvent('host', 1000, input))).toMatchObject({
                rejection: 'opponents-unavailable',
                pool: empty
            });
        }
        const pool = change(empty, startEvent('host', 1000)).pool;
        expect(change(pool, startEvent('new-manager', 1100, { groupId: 'group-host' }))).toMatchObject({
            rejection: 'search-not-current',
            pool
        });
    });

    it('caps search and proposal deadlines at the earliest party or session expiry and forgets private terms', () => {
        const waiting = change(empty, startEvent('host', 1000, { validBeforeEpochMs: 3000 })).pool;
        expect(waiting.searching[0]?.expiresAtEpochMs).toBe(3000);
        const late = change(waiting, startEvent('host', 3000));
        expect(late.pool).toEqual(empty);
        expect(late.finished).toMatchObject([{ reason: 'search-timeout' }]);
        const paired = change(waiting, { ...startEvent('guest', 1200), sessionExpiresAtEpochMs: 2000 }).pool;
        expect(paired.proposals[0]?.expiresAtEpochMs).toBe(2000);
        const expired = computeMatchmaking({
            policy,
            pool: paired,
            partySearches: [],
            command: { action: 'expire' },
            nowEpochMs: 2000
        });
        expect(expired.pool).toEqual(empty);
        expect(expired.finished.map((result) => result.reason)).toEqual(['confirmation-timeout', 'confirmation-timeout']);
        for (const result of expired.finished) {
            expect(result).not.toHaveProperty('gathering');
        }
    });

    it('charges one search per gathering against the same bound as account tickets and live proposals', () => {
        let pool = change(empty, { ...actor('solo', 1000), action: 'start' }).pool;
        for (let index = 0; index < 15; index++) {
            pool = change(pool, startEvent(`party-${index}`, 1100 + index)).pool;
        }
        expect(pool.proposals).toHaveLength(7);
        expect(change(pool, startEvent('overflow', 1200))).toMatchObject({ pool, rejection: 'search-capacity' });
        expect(change(pool, { ...actor('solo-overflow', 1200), action: 'start' })).toMatchObject({
            pool,
            rejection: 'search-capacity'
        });
    });

    it('uses the same timestamp tie break and decline path, without account confirmations or automatic entry', () => {
        const waiting = change(empty, startEvent('z', 1000)).pool;
        const paired = change(waiting, startEvent('a', 1000)).pool;
        expect(paired.proposals[0]?.leaderPrincipalId).toBe('a');
        expect(change(paired, { ...actor('a', 1200), action: 'confirm' })).toMatchObject({
            rejection: 'search-not-current',
            admission: null,
            pool: paired
        });
        expect(change(paired, { ...actor('z', 1210), action: 'cancel', sessionId: 'different', beganInEndedSession: false })).toMatchObject({
            rejection: 'search-not-current',
            pool: paired
        });
        expect(
            change(paired, { ...actor('z', 1220), action: 'cancel', sessionId: 'different', beganInEndedSession: true })
                .pool
        ).toEqual(empty);
        const declined = change(paired, { ...actor('z', 1250), action: 'cancel', beganInEndedSession: false });
        expect(declined.pool).toEqual(empty);
        expect(declined.finished.map((result) => result.reason)).toEqual(['declined', 'declined']);
    });

    it('rejects corrupted stored guest bindings, mixed proposals and disguised account parties', () => {
        const pool = change(empty, startEvent('host', 1000)).pool;
        const first = pool.searching[0]!;
        const second = change(empty, startEvent('guest', 1100)).pool.searching[0]!;
        for (const corrupt of [{ rosterRevision: '' }, { size: 0 }, { validBeforeEpochMs: 1500 }, { name: 'private' }]) {
            const gathering = { ...first.gathering, ...corrupt };
            expect(() => decodeMatchmakingPool({ ...pool, searching: [{ ...first, gathering }] }, scope)).toThrow();
        }
        const duplicate = { ...second, gathering: first.gathering };
        expect(() => decodeMatchmakingPool({ ...pool, searching: [first, duplicate] }, scope)).toThrow();

        const paired = change(pool, startEvent('guest', 1100)).pool;
        const proposal = paired.proposals[0]!;
        const [host, guest] = proposal.participants;
        const solo = change(empty, { ...actor('account', 1100), action: 'start' });
        const player = { ...solo.pool.searching[0], confirmedAtEpochMs: null };
        for (
            const participants of [
                [host, player],
                [host, guest, player],
                [host, { ...guest, confirmedAtEpochMs: 1200 }],
                [host, { ...guest, gathering: { ...guest!.gathering, size: 4 } }]
            ]
        ) {
            expect(() => decodeMatchmakingPool({ ...paired, proposals: [{ ...proposal, participants }] }, scope)).toThrow();
        }
        const party = {
            ref: { ...scope, partyId: 'fake-party' },
            rosterRevision: 1,
            leaderPrincipalId: 'host',
            searchIds: [first.searchId]
        };
        expect(() =>
            computeMatchmaking({
                policy,
                pool,
                partySearches: [party],
                command: { action: 'expire' },
                nowEpochMs: 1300
            })
        ).toThrow();
    });
});
