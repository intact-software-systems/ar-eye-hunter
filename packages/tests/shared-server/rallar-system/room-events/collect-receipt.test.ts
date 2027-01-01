import { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import { createRallarServerValidatedMatchResult } from '@shared-server/game/match-result.ts';
import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { collectReceipt } from '@shared-server/rallar-system/room-events/launch/collect-receipt.ts';
import { deriveRallarMatchStandings } from '@shared/rallar-match/standings.ts';
import { describe, expect, it } from 'vitest';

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

describe('a court that plays with two to six', () => {
    const quiz = { ...policy, capacity: 6, minimumPlayers: 2 };
    const seated = [0, 1, 2, 3, 4, 5].map((i) => ({
        ...grants[0]!,
        principalId: 'player-' + i,
        clientId: 'guest-' + i,
        sessionId: 'session-' + i
    }));
    const idle = [
        { ...grants[0]!, principalId: 'arrived-late', clientId: 'guest-late', sessionId: 'session-late' },
        { ...grants[0]!, principalId: 'never-arrived', clientId: 'guest-never', sessionId: null },
        { ...grants[0]!, principalId: 'nor-did-this-one', clientId: 'guest-nor', sessionId: null }
    ];
    const played = (count: number) =>
        data([{
            ...result,
            standings: deriveRallarMatchStandings({
                rows: seated.slice(0, count).map(({ clientId, sessionId }, i) => ({
                    principalId: clientId,
                    participantId: sessionId,
                    sessionIds: [sessionId],
                    metrics: { points: i }
                })),
                compare: (a, b) => a.metrics.points - b.metrics.points
            })
        }]);

    it.each([
        { count: 2, others: idle, points: [1, 0] },
        { count: 3, others: idle, points: [2, 1, 0] },
        { count: 3, others: [], points: [2, 1, 0] },
        { count: 6, others: [], points: [5, 4, 3, 2, 1, 0] }
    ])('awards $count players by how many played and nobody else', async ({ count, others, points }) => {
        const roster = { destination, grants: [...others, ...seated.slice(0, count)] };
        const { awards } = await collectReceipt(played(count), roster, quiz);
        expect(awards).toEqual(points.map((value, i) => ({ principalId: 'player-' + i, points: value })));
    });

    it('rejects a result below the minimum or with a player who never arrived', async () => {
        await expect(collectReceipt(played(1), { destination, grants: seated }, quiz)).rejects.toThrow();
        await expect(collectReceipt(played(3), { destination, grants: seated.slice(0, 2) }, quiz)).rejects.toThrow();
    });

    it('still needs every seat where the court has no minimum', async () => {
        await expect(collectReceipt(played(3), { destination, grants: seated.slice(0, 4) }, policy)).rejects.toThrow();
    });
});
