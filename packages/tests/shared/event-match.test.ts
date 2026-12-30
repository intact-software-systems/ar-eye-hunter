import { decodeEventMatchRequest, decodeEventMatchSnapshot } from '@shared/api/matchmaking/event-match.ts';
import { decodeMatchmakingPolicy } from '@shared/api/matchmaking/matchmaking-policy.ts';
import { decodeMatchmakingRequest } from '@shared/api/matchmaking/matchmaking-request.ts';
import { describe, expect, it } from 'vitest';

const format = { activity: 'rotation', capacity: 6, courtCapacities: [2, 1] };
const policy = { players: 2, searchTimeoutMs: 60000, confirmationTimeoutMs: 30000, maxSearching: 64 };
const request = { action: 'start-event', searchId: 'my-search', rosterRevision: 'a'.repeat(64), activity: format.activity };

describe('Guest manager matchmaking contracts', () => {
    it('requires unambiguous, bounded activities with an opposing court', () => {
        const configured = { ...policy, eventFormats: [format] };
        expect(decodeMatchmakingPolicy(configured)).toEqual(configured);
        for (
            const eventFormats of [[], [format, format], [{ ...format, capacity: 1 }], [{ ...format, courtCapacities: [1] }], [{
                ...format,
                courtCapacities: [2, 3]
            }]]
        ) {
            expect(() => decodeMatchmakingPolicy({ ...policy, eventFormats })).toThrow();
        }
    });
    it('keeps guest intent separate from account and admission authority', () => {
        expect(decodeEventMatchRequest(request)).toEqual(request);
        expect(() => decodeMatchmakingRequest(request)).toThrow();
        for (const change of [{ action: 'confirm' }, { capacity: 6 }, { rosterRevision: '' }, { size: 2 }, { principalId: 'leader' }]) {
            expect(() => decodeEventMatchRequest({ ...request, ...change })).toThrow();
        }
    });
    it('keeps the opponent and destination private until invitation handoff', () => {
        const snapshot = {
            source: { applicationId: 'game', workspaceId: 'default', groupId: 'home' },
            status: 'proposed',
            size: 3,
            opponentSize: 2,
            host: true,
            searchId: request.searchId,
            rosterRevision: request.rosterRevision,
            activity: format.activity,
            observedAtEpochMs: 500,
            expiresAtEpochMs: 1000
        };
        expect(decodeEventMatchSnapshot(snapshot)).toEqual(snapshot);
        for (const change of [{ status: 'searching' }, { opponentSize: null }, { lobby: snapshot.source }, { expiresAtEpochMs: 500 }, { opponent: 'b' }]) {
            expect(() => decodeEventMatchSnapshot({ ...snapshot, ...change })).toThrow();
        }
    });
});
