import { ROOM_MOVES_NAMESPACE, ROOM_SHARES_NAMESPACE } from '@shared-server/rallar-system/room-move-lists/room-move-list-storage.ts';
import { ROOM_TURN_ALERTS_NAMESPACE } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-storage.ts';
import { ROOM_TURN_ALERT_DELAY_MS, ROOM_TURN_ALERT_TOPIC } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert.ts';
import type { RoomShareProof } from '@shared/api/room-move-lists/room-deal.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PLAYERS_ROOM } from '../../room-players/room-players-fixture.ts';
import { createRoomTurnAlertFixture, toDevice, type RoomTurnAlertFixture } from './room-turn-alert-fixture.ts';

const DEAL = { values: ['a', 'b', 'c', 'd'], pass: null };

let alerts: RoomTurnAlertFixture;
let passedMs = 0;
let held: readonly string[];
beforeEach(async () => {
    const readClock = Date.now.bind(Date);
    passedMs = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => readClock() + passedMs);
    alerts = await createRoomTurnAlertFixture();
    await alerts.enable('ben');
    await alerts.room.deal('ada', 1, DEAL);
    held = (await alerts.room.moveLists.readOwnShare(PLAYERS_ROOM, 1, 'ada')).right!.values;
    await alerts.room.setPresent('ben', false);
});
afterEach(async () => {
    vi.restoreAllMocks();
    await alerts.room.storage.close();
});

function prove(proof: RoomShareProof, alertSeats: readonly number[] = [2]) {
    return alerts.room.command('ada', { action: 'append', listId: 'list-1', expectedNumber: 2, value: 'x', proof, alertSeats });
}

async function deliverDueAlerts(): Promise<void> {
    passedMs += ROOM_TURN_ALERT_DELAY_MS;
    await alerts.deliverAlerts();
}

async function countSignals(): Promise<number> {
    const signals = await alerts.room.storage.sql<object[]>`select 1 from resource_inbox where ri_topic_id = ${ROOM_TURN_ALERT_TOPIC}`;
    return signals.length;
}

async function countRows(namespaces: readonly string[]): Promise<readonly number[]> {
    return await Promise.all(namespaces.map(async (namespace) => (await alerts.room.runtime.findAllEntries(namespace)).length));
}

describe('a move that proves something about its share and alerts a seat', () => {
    it('is stored with the proof, and tells the seat once, also when its write was lost and it is sent again', async () => {
        const findListWithShares = alerts.room.moveLists.findListWithShares.bind(alerts.room.moveLists);
        vi.spyOn(alerts.room.moveLists, 'findListWithShares').mockImplementationOnce(async (roomRef, deal) => {
            const read = await findListWithShares(roomRef, deal);
            await alerts.room.groups.putGroup({ ...(await alerts.room.groups.findGroup(PLAYERS_ROOM))!, displayName: 'changed meanwhile' });
            return read;
        });
        const proof = { deal: 1, holds: [held[0]], lacks: [] };
        const command = prove(proof);
        const first = await alerts.room.change(command);
        expect(first).toStrictEqual({
            status: 'appended',
            move: { number: 2, seat: 1, acceptedAtEpochMs: expect.any(Number), value: 'x', proof }
        });
        expect(await alerts.room.change({ ...command, sessionId: 'ada-after-login' })).toEqual(first);
        const silent = { action: 'append', listId: 'list-1', expectedNumber: 2, value: 'x', proof } as const;
        await expect(alerts.room.change({ ...command, change: silent }))
            .rejects.toThrow('app-inbox-idempotency-conflict');
        expect(await countSignals()).toBe(1);

        await deliverDueAlerts();
        expect(alerts.sent.map(({ endpoint }) => endpoint)).toEqual([toDevice('ben').endpoint]);
    });

    it('tells nobody when the proof or the seat is wrong', async () => {
        const untrue = { deal: 1, holds: [], lacks: [held[0]] };
        expect(await alerts.room.change(prove(untrue))).toEqual({ status: 'refused', code: 'values-held' });
        const ownSeat = prove({ deal: 1, holds: held, lacks: [] }, [1]);
        expect(await alerts.room.change(ownSeat)).toEqual({ status: 'refused', code: 'alert-seat-invalid' });
        expect(await countSignals()).toBe(0);
    });

    it('is the last move no longer once a deal follows, so its alert is dropped', async () => {
        await alerts.room.change(prove({ deal: 1, holds: held, lacks: [] }));
        await alerts.room.deal('ada', 3, DEAL);
        await deliverDueAlerts();
        expect(alerts.sent).toEqual([]);
    });
});

describe('the rows of a list with a deal and a pending alert', () => {
    beforeEach(async () => {
        await alerts.room.change(prove({ deal: 1, holds: held, lacks: [] }));
        expect(await countRows([ROOM_MOVES_NAMESPACE, ROOM_SHARES_NAMESPACE, ROOM_TURN_ALERTS_NAMESPACE])).toEqual([2, 1, 1]);
    });

    it('go when another list replaces it, which leaves the consent and tells nobody', async () => {
        await alerts.room.report('ada', 2, 'won');
        expect(await alerts.room.open('ada', 'list-2')).toMatchObject({ status: 'opened', list: { seats: [{ principalId: 'ada' }] } });
        expect(await countRows([ROOM_MOVES_NAMESPACE, ROOM_SHARES_NAMESPACE, ROOM_TURN_ALERTS_NAMESPACE])).toEqual([0, 0, 1]);
        await deliverDueAlerts();
        expect(alerts.sent).toEqual([]);
    });

    it('go with the room, and so does the consent', async () => {
        await alerts.room.deleteRoom();
        expect(await countRows([ROOM_MOVES_NAMESPACE, ROOM_SHARES_NAMESPACE, ROOM_TURN_ALERTS_NAMESPACE])).toEqual([0, 0, 0]);
        await deliverDueAlerts();
        expect(alerts.sent).toEqual([]);
    });
});
