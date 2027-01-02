import { ROOM_TURN_ALERTS_NAMESPACE } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-storage.ts';
import type { GroupMember } from '@shared/api/group-types.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { PLAYERS_ROOM } from '../../room-players/room-players-fixture.ts';
import { createRoomTurnAlertFixture, toDevice, type RoomTurnAlertFixture } from './room-turn-alert-fixture.ts';

let alerts: RoomTurnAlertFixture;
beforeEach(async () => {
    alerts = await createRoomTurnAlertFixture();
});
afterEach(async () => await alerts.room.storage.close());

async function readConsentRevisions(): Promise<readonly number[]> {
    const stored = await alerts.room.turnAlerts.readRoom(PLAYERS_ROOM);
    return stored.flatMap(({ value }) => value.devices.map(({ revision }) => revision));
}

it('enables a present player\'s device once, and its last withdrawal leaves no row', async () => {
    expect(await alerts.enable('ben')).toEqual({ status: 'enabled' });
    const revisions = await readConsentRevisions();
    expect(await alerts.enable('ben')).toEqual({ status: 'enabled' });
    expect(await readConsentRevisions()).toEqual(revisions);

    await alerts.room.setPresent('ben', false);
    expect(await alerts.change('ben', { action: 'disable', endpoint: toDevice('other').endpoint })).toEqual({ status: 'disabled' });
    expect(await alerts.readDevices('ben')).toEqual([toDevice('ben').endpoint]);
    expect(await alerts.change('ben', { action: 'disable', endpoint: toDevice('ben').endpoint })).toEqual({ status: 'disabled' });
    expect(await alerts.room.runtime.findAllEntries(ROOM_TURN_ALERTS_NAMESPACE)).toEqual([]);
});

it('withdraws only the caller\'s own device', async () => {
    await alerts.enable('ben');
    expect(await alerts.change('ada', { action: 'disable', endpoint: toDevice('ben').endpoint })).toEqual({ status: 'disabled' });
    expect(await alerts.readDevices('ben')).toEqual([toDevice('ben').endpoint]);
});

it('enables a guest like an account, until the guest\'s time in the room is over', async () => {
    const ben = (await alerts.room.groups.findMember({ ...PLAYERS_ROOM, principalId: 'ben' }))!;
    const seat = async (admittedAtEpochMs: number) =>
        await alerts.room.groups.putMember({
            ...ben,
            guestLease: { admittedAtEpochMs, expiresAtEpochMs: admittedAtEpochMs + ROOM_GUEST_LIFETIME_MS }
        } as GroupMember);
    await seat(Date.now() - 1_000);
    expect(await alerts.enable('ben')).toEqual({ status: 'enabled' });
    await seat(Date.now() - ROOM_GUEST_LIFETIME_MS);
    expect(await alerts.enable('ben', toDevice('ben-tablet'))).toEqual({ status: 'refused', code: 'not-present-player' });
});

it('enables nothing for a spectator, a stranger or a player who is away', async () => {
    await alerts.room.setPresent('ben', false);
    for (const principalId of ['eve', 'mallory', 'ben']) {
        expect(await alerts.enable(principalId)).toEqual({ status: 'refused', code: 'not-present-player' });
    }
    expect(await readConsentRevisions()).toEqual([]);
});

it('keeps at most eight devices of a player, and still replaces the keys of one of them', async () => {
    for (let device = 1; device <= 8; device++) {
        await alerts.enable('ben', toDevice(`device-${device}`));
    }
    expect(await alerts.enable('ben', toDevice('device-9'))).toEqual({ status: 'refused', code: 'too-many-devices' });
    expect(await alerts.enable('ben', toDevice('device-1', 'B'.repeat(21) + 'A'))).toEqual({ status: 'enabled' });
    expect(await alerts.readDevices('ben')).toHaveLength(8);
    expect(new Set(await readConsentRevisions()).size).toBe(8);
});

it('gives a device to the player who enabled it last', async () => {
    await alerts.enable('ben', toDevice('shared'));
    await alerts.enable('ben', toDevice('ben'));
    await alerts.enable('ada', toDevice('shared'));
    expect(await alerts.readDevices('ada')).toEqual([toDevice('shared').endpoint]);
    expect(await alerts.readDevices('ben')).toEqual([toDevice('ben').endpoint]);
    await alerts.enable('ada', toDevice('ben'));
    expect(await alerts.readDevices('ben')).toEqual([]);
});

it('stores no device for a player who leaves between the read and the write', async () => {
    const readRoom = alerts.room.turnAlerts.readRoom.bind(alerts.room.turnAlerts);
    vi.spyOn(alerts.room.turnAlerts, 'readRoom').mockImplementationOnce(async (roomRef) => {
        const stored = await readRoom(roomRef);
        await alerts.room.leave('ben');
        return stored;
    });
    expect(await alerts.enable('ben')).toEqual({ status: 'refused', code: 'not-present-player' });
    expect(await readConsentRevisions()).toEqual([]);
});

it('refuses a device of an unknown push service before anything is stored', async () => {
    await expect(alerts.enable('ben', { ...toDevice('ben'), endpoint: 'https://push.example.com/ben' })).rejects.toThrow(/Web Push provider/);
    expect(await readConsentRevisions()).toEqual([]);
});
