import { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import { createRallarServerValidatedMatchResult } from '@shared-server/game/match-result.ts';
import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { collectReceipt } from '@shared-server/rallar-system/room-events/launch/collect-receipt.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import { deriveRallarMatchStandings } from '@shared/rallar-match/standings.ts';
import { describe, expect, it } from 'vitest';

const scope = { applicationId: 'cards', workspaceId: 'default' };
const room = { ...scope, groupId: 'destination' };
const binding = { ...scope, namespace: 'cards', storeName: 'hearts' };
const roomSave = { from: 'room-save', authority: 'cards', namespace: 'cards', storeName: 'hearts' } as const;
const policy = {
    result: roomSave,
    destination: scope,
    capacity: 4,
    activity: 'hearts',
    protocol: 'hearts.v1',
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
const noMoveList = { findList: async () => null };

function saved(results: readonly object[], state: object = { id: 'match', groupId: room.groupId, results }) {
    const data = new RoomOwnedAppData({
        findEntry: async (key) => ({
            ...key,
            revision: 1,
            schemaVersion: 1,
            expireAtTimestamp: 200,
            updatedTimestamp: new Date(100).toISOString(),
            value: encodeJsonWireValue(state)
        })
    }, [binding]);
    return { data, moveLists: noMoveList };
}

it('uses the native ranks including ties and returns only host identities plus a stable receipt', async () => {
    const receipt = await collectReceipt(saved([result]), launch, policy);
    expect(receipt).toEqual({
        destination,
        trust: 'server-validated',
        digest: expect.stringMatching(/^[a-f0-9]{64}$/),
        awards: [{ principalId: 'player-1', points: 3 }, { principalId: 'player-2', points: 3 }, { principalId: 'player-0', points: 1 }, {
            principalId: 'player-3',
            points: 0
        }]
    });
    expect(await collectReceipt(saved([result]), launch, policy)).toEqual(receipt);
});
it('rejects unfinished, ambiguous or unbound saves', async () => {
    for (const results of [[], [result, result]]) {
        await expect(collectReceipt(saved(results), launch, policy)).rejects.toThrow();
    }
    await expect(collectReceipt(saved([result]), launch, { ...policy, result: { ...roomSave, storeName: 'other' } })).rejects.toThrow();
    await expect(collectReceipt(saved([result]), { ...launch, grants: grants.slice(1) }, policy)).rejects.toThrow();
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
        await expect(collectReceipt(saved([{ ...result, ...patch }]), launch, policy)).rejects.toThrow();
    }
});

it('rejects a match that finished before it started, and tie groups that do not follow the ranks', async () => {
    const reversed = { ...result, startedAtEpochMs: result.finishedAtEpochMs + 1 };
    await expect(collectReceipt(saved([reversed]), launch, policy)).rejects.toThrow('Unbound native result');
    // The tied second and the next rank each in a wrong group.
    for (const [index, tieGroup] of [[1, 2], [2, 3]]) {
        const rows = standings.map((row, at) => at === index ? { ...row, tieGroup } : row);
        await expect(collectReceipt(saved([{ ...result, standings: rows }]), launch, policy)).rejects.toThrow('Invalid native tie group');
    }
});

it('collects only for the game and the app that the deployment names', async () => {
    for (const wrong of [{ activity: 'trivia' }, { destination: { ...scope, workspaceId: 'other' } }]) {
        await expect(collectReceipt(saved([result]), launch, { ...policy, ...wrong })).rejects.toThrow('Wrong court deployment');
    }
});

it('binds a single native result to the exact room and occurrence without accepting ambiguous saves', async () => {
    const state = { roomRef: room, matchId: 'match', result, courtOccurrence: 1 };
    const receipt = await collectReceipt(saved([], state), launch, policy);
    expect(receipt).toEqual(await collectReceipt(saved([result]), launch, policy));
    for (
        const change of [{ matchId: 'old' }, { courtOccurrence: 2 }, { roomRef: { ...room, workspaceId: 'other' } }, { result: null }, { results: [result] }]
    ) {
        await expect(collectReceipt(saved([], { ...state, ...change }), launch, policy)).rejects.toThrow();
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
        saved([{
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

describe('a result the players agree on', () => {
    const agreement = { ...policy, result: { from: 'player-agreement' } } as const;
    const value = {
        standings: [3, 1, 1, 4].map((rank, index) => ({ principalId: 'guest-' + index, rank }))
    };
    const record: RoomMoveListRecord = {
        roomRef: room,
        listId: 'match',
        rulesId: 'hearts.v1',
        seats: grants.map(({ clientId }, index) => ({ seat: index + 1, principalId: clientId })),
        openedAtEpochMs: 1,
        lastNumber: 0,
        listBytes: 0,
        reports: [1, 2, 3, 4].map((seat) => ({ seat, value }))
    };

    const entry = { key: 'destination', value: '', expireAtTimestamp: 200, updatedTimestamp: '', revision: 1 };

    function recorded(change: Partial<RoomMoveListRecord>) {
        const moveLists = { findList: async () => ({ entry, value: { ...record, ...change } }) };
        return { ...saved([]), moveLists };
    }

    function reportedByAll(standings: ApiJsonValue) {
        return recorded({ reports: record.reports.map(({ seat }) => ({ seat, value: { standings } })) });
    }

    it('gives the points by the agreed ranks and names the players as its source', async () => {
        const receipt = await collectReceipt(recorded({}), launch, agreement);
        expect(receipt).toEqual({
            destination,
            trust: 'player-agreed',
            digest: expect.stringMatching(/^[a-f0-9]{64}$/),
            awards: [
                { principalId: 'player-1', points: 3 },
                { principalId: 'player-2', points: 3 },
                { principalId: 'player-0', points: 1 },
                { principalId: 'player-3', points: 0 }
            ]
        });
        expect(await collectReceipt(recorded({}), launch, agreement)).toEqual(receipt);
    });

    it('finds the seat of each player in any seat order', async () => {
        const seats = [...record.seats].reverse().map(({ principalId }, index) => ({ seat: index + 1, principalId }));
        const standings = [...value.standings].reverse();
        const reports = record.reports.map(({ seat }) => ({ seat, value: { standings } }));
        const { awards } = await collectReceipt(recorded({ seats, reports }), launch, agreement);
        expect(awards.find(({ principalId }) => principalId === 'player-0')?.points).toBe(1);
    });

    it('waits until every seat reported the same', async () => {
        const other = { seat: 4, value: { standings: [] } };
        for (const reports of [[], record.reports.slice(1), [...record.reports.slice(0, 3), other]]) {
            await expect(collectReceipt(recorded({ reports }), launch, agreement)).rejects.toThrow('agreed');
        }
    });

    it('takes only the list of this match, by its rules and its players', async () => {
        const alone = { seats: record.seats.slice(0, 1), reports: record.reports.slice(0, 1) };
        const stranger = [...record.seats.slice(0, 3), { seat: 4, principalId: 'stranger' }];
        for (const change of [{ listId: 'other' }, { rulesId: 'hearts.v2' }, alone, { seats: stranger }]) {
            await expect(collectReceipt(recorded(change), launch, agreement)).rejects.toThrow();
        }
        await expect(collectReceipt(recorded({}), { ...launch, grants: grants.slice(1) }, agreement)).rejects.toThrow();
        await expect(collectReceipt({ ...saved([]), moveLists: noMoveList }, launch, agreement)).rejects.toThrow();
    });

    it('refuses standings that do not rank exactly the seated players', async () => {
        const [first, second, third, fourth] = value.standings;
        for (
            const standings of [
                null,
                [first, second, third],
                [first, second, third, { ...fourth, principalId: 'stranger' }],
                [first, second, second, fourth],
                [first, second, third, { ...fourth, rank: 5 }],
                [first, { ...second, rank: 0 }, third, fourth],
                [first, second, third, { ...fourth, points: 9 }]
            ]
        ) {
            await expect(collectReceipt(reportedByAll(standings), launch, agreement)).rejects.toThrow();
        }
    });

    it('ranks every player of the court also where a result may hold fewer', async () => {
        const { standings: [, second, third] } = value;
        const reports = record.reports.map(({ seat }) => ({ seat, value: { standings: [second, third] } }));
        await expect(collectReceipt(recorded({ reports }), launch, { ...agreement, minimumPlayers: 2 })).rejects.toThrow('every player');
    });

    it('reads the source that the settings name, whatever the other one holds', async () => {
        const both = { data: saved([result]).data, moveLists: recorded({}).moveLists };
        expect((await collectReceipt(both, launch, policy)).trust).toBe('server-validated');
        expect((await collectReceipt(both, launch, agreement)).trust).toBe('player-agreed');
        await expect(collectReceipt(recorded({}), launch, policy)).rejects.toThrow();
        await expect(collectReceipt(saved([result]), launch, agreement)).rejects.toThrow();
    });
});
