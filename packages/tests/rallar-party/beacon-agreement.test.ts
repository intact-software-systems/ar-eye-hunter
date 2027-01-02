import { expect, it } from 'vitest';

import { collectReceipt } from '@shared-server/rallar-system/room-events/launch/collect-receipt.ts';
import type { RoomMatchRules } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';
import type { CourtDestinationPolicy } from '@shared/api/room-guests/court-destination-policy.ts';

import { computeBeaconRanks } from '../../../apps/rallar-party/src/replay-beacon-race.ts';
import { createWatchedRoom, PARTY_COURT, SimulatedCourt } from '../shared-web/rooms/move-list/match/simulated-match-list.ts';

const names = ['ada', 'ben', 'cleo'];
const rules: Partial<RoomMatchRules> = {
    minimumPlayers: 2,
    computeRanks: (moves, list) => computeBeaconRanks('en', list, moves)
};

/** Cleo leaves during the third of five heats, so each later heat ends without her score. */
async function raceWithoutCleoAtTheEnd(room: SimulatedCourt, seatRules = rules): Promise<void> {
    names.forEach((name) => room.open(name, seatRules));
    await room.advance(1_000);
    await room.start('ada');
    await room.advance(10_000);
    for (let heat = 1; heat <= 5; heat += 1) {
        if (heat === 3) {
            room.close('cleo');
        }
        await room.advance(20_000);
        for (const [index, name] of names.entries()) {
            if (room.pages.has(name)) {
                await room.play(name, { kind: 'score', heat, count: 9 - index });
            }
        }
        await room.advance(10_000);
        expect(room.view('ben').status).toBe('playing');
        await room.play('ben', { kind: 'next', heat });
        await room.advance(3_000);
    }
}

/** What the evening collects from the court as its list is now. */
function collect({ record, snapshot }: SimulatedCourt) {
    const destination = snapshot.group.eventRoom!.destination!;
    const policy: CourtDestinationPolicy = {
        activity: destination.activity,
        destination: destination.room,
        capacity: 6,
        minimumPlayers: 2,
        protocol: record!.rulesId,
        launchUrl: 'https://party.test/',
        returnUrl: destination.returnUrl,
        result: { from: 'player-agreement' }
    };
    const grants = names.map((name) => ({
        principalId: 'evening-' + name,
        partyId: 'party-' + name,
        offerRevision: 1,
        clientId: name,
        issuerSessionId: 'host',
        digest: 'a'.repeat(64),
        expiresAtEpochMs: Number.MAX_SAFE_INTEGER,
        sessionId: name
    }));
    const entry = { key: 'list', value: '', expireAtTimestamp: 1, updatedTimestamp: '', revision: 1 };
    return collectReceipt(
        { data: { read: async () => [] }, moveLists: { findList: async () => ({ entry, value: record! }) } },
        { destination, grants },
        policy
    );
}

it('gives a court its points after one of three racers left, and shows her the result without a word from her page', async () => {
    const court = new SimulatedCourt(PARTY_COURT);
    await raceWithoutCleoAtTheEnd(court);
    expect([court.view('ada').status, court.view('ben').status]).toEqual(['agreed', 'agreed']);
    const receipt = await collect(court);
    expect(receipt).toMatchObject({
        trust: 'player-agreed',
        awards: [
            { principalId: 'evening-ada', points: 2 },
            { principalId: 'evening-ben', points: 1 },
            { principalId: 'evening-cleo', points: 0 }
        ]
    });

    const sent = court.sent.length;
    court.open('cleo', rules);
    await court.advance(60_000);
    expect(court.view('cleo')).toMatchObject({ status: 'agreed', seat: 3, canPlayAgain: false, moves: { length: court.moves.length } });
    expect(court.sent.slice(sent)).toEqual([]);
    expect(await collect(court)).toEqual(receipt);
});

it('lets a private room race again with the racer who left, once she is back', async () => {
    const room = new SimulatedCourt(createWatchedRoom(names, 6));
    const privateRules = { ...rules, matchId: null };
    await raceWithoutCleoAtTheEnd(room, privateRules);
    room.open('cleo', privateRules);
    await room.advance(1_000);
    expect(names.map((name) => room.view(name))).toEqual(
        names.map(() => expect.objectContaining({ status: 'agreed', canPlayAgain: true }))
    );
    room.pages.get('ben')!.match.playAgain();
    await room.advance(1_000);
    for (const [index, name] of names.entries()) {
        expect(room.view(name)).toMatchObject({ status: 'playing', seat: index + 1, moves: [], refusal: null });
    }
});
