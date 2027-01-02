import { collectReceipt } from '@shared-server/rallar-system/room-events/launch/collect-receipt.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { CourtDestinationPolicy } from '@shared/api/room-guests/court-destination-policy.ts';
import type { RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import { expect, it } from 'vitest';

const scope = { applicationId: 'cards', workspaceId: 'default' };
const room = { ...scope, groupId: 'destination' };
const policy: CourtDestinationPolicy = {
    result: { from: 'player-agreement' },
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
    return { moveLists };
}

function reportedByAll(standings: ApiJsonValue) {
    return recorded({ reports: record.reports.map(({ seat }) => ({ seat, value: { standings } })) });
}

it('gives the points by the agreed ranks, ties included, and returns only host identities plus a stable receipt', async () => {
    const receipt = await collectReceipt(recorded({}), launch, policy);
    expect(receipt).toEqual({
        destination,
        digest: expect.stringMatching(/^[a-f0-9]{64}$/),
        awards: [
            { principalId: 'player-1', points: 3 },
            { principalId: 'player-2', points: 3 },
            { principalId: 'player-0', points: 1 },
            { principalId: 'player-3', points: 0 }
        ]
    });
    expect(await collectReceipt(recorded({}), launch, policy)).toEqual(receipt);
});

it('finds the seat of each player in any seat order', async () => {
    const seats = [...record.seats].reverse().map(({ principalId }, index) => ({ seat: index + 1, principalId }));
    const standings = [...value.standings].reverse();
    const reports = record.reports.map(({ seat }) => ({ seat, value: { standings } }));
    const { awards } = await collectReceipt(recorded({ seats, reports }), launch, policy);
    expect(awards.find(({ principalId }) => principalId === 'player-0')?.points).toBe(1);
});

it('waits until every seat reported the same', async () => {
    const other = { seat: 4, value: { standings: [] } };
    for (const reports of [[], record.reports.slice(1), [...record.reports.slice(0, 3), other]]) {
        await expect(collectReceipt(recorded({ reports }), launch, policy)).rejects.toThrow('agreed');
    }
});

it('takes only the list of this match, by its rules and its players', async () => {
    const alone = { seats: record.seats.slice(0, 1), reports: record.reports.slice(0, 1) };
    const stranger = [...record.seats.slice(0, 3), { seat: 4, principalId: 'stranger' }];
    for (const change of [{ listId: 'other' }, { rulesId: 'hearts.v2' }, alone, { seats: stranger }]) {
        await expect(collectReceipt(recorded(change), launch, policy)).rejects.toThrow();
    }
    await expect(collectReceipt(recorded({}), { ...launch, grants: grants.slice(1) }, policy)).rejects.toThrow();
    await expect(collectReceipt({ moveLists: { findList: async () => null } }, launch, policy)).rejects.toThrow();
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
        await expect(collectReceipt(reportedByAll(standings), launch, policy)).rejects.toThrow();
    }
});

it('gives points to the seats of the list only, where a court plays with fewer', async () => {
    const party = { ...policy, minimumPlayers: 2 };
    const played = (count: number) => {
        const standings = value.standings.slice(0, count).map(({ principalId }, index) => ({ principalId, rank: index + 1 }));
        return recorded({
            seats: record.seats.slice(0, count),
            reports: record.reports.slice(0, count).map(({ seat }) => ({ seat, value: { standings } }))
        });
    };
    for (const [count, points] of [[2, [1, 0]], [3, [2, 1, 0]]] as const) {
        const { awards } = await collectReceipt(played(count), launch, party);
        expect(awards).toEqual(points.map((value, index) => ({ principalId: 'player-' + index, points: value })));
    }
    await expect(collectReceipt(played(1), launch, party)).rejects.toThrow('Incomplete court roster');
    await expect(collectReceipt(played(3), launch, policy)).rejects.toThrow('Incomplete court roster');
    await expect(collectReceipt(played(3), { ...launch, grants: grants.slice(1) }, party)).rejects.toThrow('outside this court');
    await expect(collectReceipt(recorded({}), launch, { ...party, capacity: 3 })).rejects.toThrow('Incomplete court roster');
});

it('ranks exactly the players of the list also where a match may have fewer than the court', async () => {
    const { standings: [, second, third] } = value;
    const party = { ...policy, minimumPlayers: 2 };
    const reports = record.reports.map(({ seat }) => ({ seat, value: { standings: [second, third] } }));
    await expect(collectReceipt(recorded({ reports }), launch, party)).rejects.toThrow('every player');
    const seats = record.seats.slice(0, 2);
    const unseated = record.reports.slice(0, 2).map(({ seat }) => ({ seat, value: { standings: [second, third] } }));
    await expect(collectReceipt(recorded({ seats, reports: unseated }), launch, party)).rejects.toThrow('every player');
});

it('collects only for the game and the app that the deployment names', async () => {
    for (const wrong of [{ activity: 'trivia' }, { destination: { ...scope, workspaceId: 'other' } }]) {
        await expect(collectReceipt(recorded({}), launch, { ...policy, ...wrong })).rejects.toThrow('Wrong court deployment');
    }
});
