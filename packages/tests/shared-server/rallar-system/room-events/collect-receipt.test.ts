import { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import { createRallarServerValidatedMatchResult } from '@shared-server/game/match-result.ts';
import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { collectReceipt } from '@shared-server/rallar-system/room-events/launch/collect-receipt.ts';
import { deriveRallarMatchStandings } from '@shared/rallar-match/standings.ts';
import { expect, it } from 'vitest';

const scope = { applicationId: 'cards', workspaceId: 'default' };
const room = { ...scope, groupId: 'destination' };
const binding = { ...scope, namespace: 'cards', storeName: 'hearts' };
const policy = {
    ...binding,
    destination: scope,
    capacity: 4,
    activity: 'hearts',
    protocol: 'hearts.v1',
    authority: 'cards',
    launchUrl: 'https://cards.example/',
    returnUrl: 'https://table.example/'
};
const destination = {
    room,
    lobby: { ...scope, applicationId: 'table', groupId: 'lobby' },
    courtId: 'court',
    occurrence: 1,
    matchId: 'match',
    activity: 'hearts',
    returnUrl: policy.returnUrl
};
const grants = [0, 1, 2, 3].map((i) => ({
    principalId: 'player-' + i,
    partyId: 'party-' + i,
    offerRevision: 1,
    clientId: 'guest-' + i,
    issuerSessionId: 'host-' + i,
    digest: 'a'.repeat(64),
    expiresAtEpochMs: 150,
    sessionId: 'session-' + i
}));
const launch = { destination, grants };
const standings = deriveRallarMatchStandings({
    rows: grants.map(({ clientId, sessionId }, i) => ({
        principalId: clientId,
        participantId: sessionId,
        sessionIds: [sessionId],
        metrics: { points: [10, 5, 5, 22][i] }
    })),
    compare: (a, b) => a.metrics.points - b.metrics.points
});
const result = createRallarServerValidatedMatchResult({
    roomRef: room,
    protocol: policy.protocol,
    matchId: 'match',
    resultId: 'match',
    authority: { kind: 'server', id: 'cards', epoch: 1 },
    startedAtEpochMs: 1,
    finishedAtEpochMs: 100,
    standings,
    summary: { hands: 2 }
});
function data(results: readonly object[], state: object = { id: 'match', groupId: room.groupId, results }) {
    return new RoomOwnedAppData({
        findEntry: async (key) => ({
            ...key,
            revision: 1,
            schemaVersion: 1,
            expireAtTimestamp: 200,
            updatedTimestamp: new Date(100).toISOString(),
            value: encodeJsonWireValue(state)
        })
    }, [binding]);
}
it('uses the native ranks including ties and returns only host identities plus a stable receipt', async () => {
    const receipt = await collectReceipt(data([result]), launch, policy);
    expect(receipt).toEqual({
        destination,
        digest: expect.stringMatching(/^[a-f0-9]{64}$/),
        idempotencyKey: result.idempotencyKey,
        finishedAtEpochMs: 100,
        awards: [{ principalId: 'player-1', points: 3 }, { principalId: 'player-2', points: 3 }, { principalId: 'player-0', points: 1 }, {
            principalId: 'player-3',
            points: 0
        }]
    });
    expect(await collectReceipt(data([result]), launch, policy)).toEqual(receipt);
});
it('rejects unfinished, ambiguous or unbound saves', async () => {
    for (const results of [[], [result, result]]) {
        await expect(collectReceipt(data(results), launch, policy)).rejects.toThrow();
    }
    await expect(collectReceipt(data([result]), launch, { ...policy, storeName: 'other' })).rejects.toThrow();
    await expect(collectReceipt(data([result]), { ...launch, grants: grants.slice(1) }, policy)).rejects.toThrow();
});
it('rejects a substituted identity, authority, room, result or standing', async () => {
    for (
        const patch of [
            { authority: { ...result.authority, id: 'other' } },
            { trust: 'room-trusted' },
            { roomRef: { ...room, groupId: 'other' } },
            { idempotencyKey: 'other' },
            { matchId: 'other' },
            { protocol: 'other' },
            { standings: [standings[0], ...standings.slice(0, 3)] },
            ...[{ principalId: 'guest-0' }, { sessionIds: ['extra'] }, { rank: 2 }].map((change) => ({
                standings: [{ ...standings[0], ...change }, ...standings.slice(1)]
            }))
        ]
    ) {
        await expect(collectReceipt(data([{ ...result, ...patch }]), launch, policy)).rejects.toThrow();
    }
});

it('binds a single native result to the exact room and occurrence without accepting ambiguous saves', async () => {
    const state = { roomRef: room, matchId: 'match', result, courtOccurrence: 1 };
    const receipt = await collectReceipt(data([], state), launch, policy);
    expect(receipt).toEqual(await collectReceipt(data([result]), launch, policy));
    for (
        const change of [{ matchId: 'old' }, { courtOccurrence: 2 }, { roomRef: { ...room, workspaceId: 'other' } }, { result: null }, { results: [result] }]
    ) {
        await expect(collectReceipt(data([], { ...state, ...change }), launch, policy)).rejects.toThrow();
    }
});
