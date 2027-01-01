import { expect, it } from 'vitest';

import { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import { createRallarServerValidatedMatchResult } from '@shared-server/game/match-result.ts';
import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { collectReceipt } from '@shared-server/rallar-system/room-events/launch/collect-receipt.ts';
import { issueLaunch, redeemLaunch } from '@shared-server/rallar-system/room-events/launch/exchange.ts';
import { createRoomEvent, projectRoomEvent } from '@shared/api/room-events/room-event.ts';
import {
    assertDestinationCapacity,
    decodeCourtDestinations,
    resolveCourtDestination
} from '@shared/api/room-guests/court-destination-policy.ts';
import { deriveRallarMatchStandings } from '@shared/rallar-match/standings.ts';

const lobby = { applicationId: 'night', workspaceId: 'default', groupId: 'evening' };
const policy = {
    activity: 'race',
    destination: { applicationId: 'party', workspaceId: 'default' },
    capacity: 6,
    minimumCapacity: 2,
    requireFullCourt: true,
    protocol: 'race.v1',
    authority: 'party',
    namespace: 'party',
    storeName: 'race',
    launchUrl: 'https://party.test/race',
    returnUrl: 'https://night.test/'
} as const;

it('allows only explicitly configured whole seat counts and keeps other games fixed', () => {
    for (const minimumCapacity of [0, 1.5, 7, '2', null]) {
        expect(() => decodeCourtDestinations([{ ...policy, minimumCapacity }])).toThrow();
    }
    const { minimumCapacity, ...fixed } = policy;
    expect(() => assertDestinationCapacity([fixed], 'race', minimumCapacity)).toThrow();
    expect(() => assertDestinationCapacity([fixed], 'race', 6)).not.toThrow();
    for (const seats of [1, 2.5, 7]) {
        expect(() => assertDestinationCapacity([policy], 'race', seats)).toThrow();
    }
});

it.each([2, 3, 4, 5, 6])('requires all %i selected seats to launch, then awards only the claimed roster', async (capacity) => {
    const policies = decodeCourtDestinations([policy]);
    assertDestinationCapacity(policies, 'race', capacity);
    const court = { groupId: 'court', activity: 'race', capacity };
    const deployment = resolveCourtDestination(policies, court)!;
    const created = createRoomEvent({
        lobby,
        organizerId: 'host',
        guestHosted: true,
        nowEpochMs: 1,
        command: { action: 'create', closesAt: 10000, courts: [court] }
    });
    const seats = Array.from({ length: capacity }, (_, index) => ({
        principalId: 'player-' + index,
        partyId: 'party-' + index,
        offerRevision: 2,
        deadline: null
    }));
    const projection = { nowEpochMs: 2, courtDestinations: policies };
    const empty = created.courts[0]!;
    const waiting = { ...created, courts: [{ ...empty, seats: seats.slice(1) }] };
    expect(projectRoomEvent(waiting, 'host', projection).courts[0]?.allClaimed).toBeUndefined();
    let event: typeof created = { ...created, courts: [{ ...empty, seats }] };
    expect(projectRoomEvent(event, 'host', projection).courts[0]?.allClaimed).toBe(true);
    for (const [index, seat] of seats.entries()) {
        const digest = String(index).repeat(64);
        const offer = { partyId: seat.partyId, offerRevision: seat.offerRevision, deadline: null, groupId: 'court', occurrence: 1 };
        const input = { principalId: seat.principalId, sessionId: 'host-' + index, offer, digest, origin: 'https://night.test' };
        const launch = issueLaunch({ event, policy: deployment, input, now: 3 });
        const redemption = { origin: 'https://party.test', digest, sessionId: 'racer-' + index };
        event = redeemLaunch({ event: launch, policy: deployment, input: redemption, now: 4 });
    }
    const launch = event.destinations![0]!;
    const { room, matchId } = launch.destination;
    const standings = deriveRallarMatchStandings({
        rows: launch.grants.map(({ sessionId, clientId }, index) => ({
            participantId: sessionId!,
            principalId: clientId,
            sessionIds: [sessionId!],
            metrics: { points: index }
        }))
    });
    const result = createRallarServerValidatedMatchResult({
        roomRef: room,
        matchId,
        resultId: matchId,
        protocol: 'race.v1',
        authority: { kind: 'server', id: 'party', epoch: 1 },
        startedAtEpochMs: 5,
        finishedAtEpochMs: 6,
        standings,
        summary: 'race'
    });
    const data = new RoomOwnedAppData({
        findEntry: async (key) => ({
            ...key,
            revision: 1,
            schemaVersion: 1,
            expireAtTimestamp: 10000,
            updatedTimestamp: new Date(6).toISOString(),
            value: encodeJsonWireValue({ roomRef: room, matchId, courtOccurrence: 1, result })
        })
    }, [{ ...policy.destination, namespace: 'party', storeName: 'race' }]);
    const receipt = await collectReceipt(data, launch, deployment);
    expect(receipt.awards).toEqual(seats.map(({ principalId }, points) => ({ principalId, points })).reverse());
});
