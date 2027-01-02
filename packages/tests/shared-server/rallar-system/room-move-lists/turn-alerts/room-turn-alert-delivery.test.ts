import { MAX_GROUP_PRESENCE_LEASE_MS } from '@shared-server/rallar-system/presence/presence-lease.ts';
import {
    ROOM_TURN_ALERT_DELAY_MS,
    ROOM_TURN_ALERT_LIFETIME_MS,
    ROOM_TURN_ALERT_TOPIC
} from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert.ts';
import type { GroupMember } from '@shared/api/group-types.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MOVE_LIST_ROOM, SESSION_LEASE_MS } from '../room-move-list-fixture.ts';
import { createRoomTurnAlertFixture, toDevice, type RoomTurnAlertFixture } from './room-turn-alert-fixture.ts';

let alerts: RoomTurnAlertFixture;
let passedMs = 0;
beforeEach(async () => {
    const readClock = Date.now.bind(Date);
    passedMs = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => readClock() + passedMs);
    alerts = await createRoomTurnAlertFixture();
    await alerts.enable('ben');
});
afterEach(async () => {
    vi.restoreAllMocks();
    await alerts.room.storage.close();
});

function passDelay(): void {
    passedMs += ROOM_TURN_ALERT_DELAY_MS;
}

/** Ben closes the game, Ada moves, and the alert comes due. */
async function moveWhileBenIsAway(): Promise<void> {
    await alerts.room.setPresent('ben', false);
    expect(await alerts.appendFor('ada', 1, [2])).toMatchObject({ status: 'appended' });
    passDelay();
}

async function readSignals() {
    return await alerts.room.storage.sql<{ resource: string; }[]>`
        select ri_resource as resource from resource_inbox where ri_topic_id = ${ROOM_TURN_ALERT_TOPIC}`;
}

describe('an alert about a move', () => {
    it('reaches every device of an away player ten seconds after the move, and nobody else', async () => {
        await alerts.enable('ben', toDevice('ben-tablet'));
        await alerts.enable('ada');
        await alerts.room.setPresent('ben', false);
        await alerts.appendFor('ada', 1, [2]);
        await alerts.deliverAlerts();
        expect(alerts.sent).toEqual([]);

        passDelay();
        await alerts.deliverAlerts();
        expect(alerts.sent.map(({ endpoint }) => endpoint).sort()).toEqual([toDevice('ben').endpoint, toDevice('ben-tablet').endpoint]);
        expect(alerts.sent[0].ttlSeconds).toBe((ROOM_TURN_ALERT_LIFETIME_MS - ROOM_TURN_ALERT_DELAY_MS) / 1_000);

        await alerts.deliverAlerts();
        expect(alerts.sent).toHaveLength(2);
    });

    it('replaces the earlier alert of the same room and player', async () => {
        await moveWhileBenIsAway();
        await alerts.deliverAlerts();
        await alerts.room.setPresent('ben', true);
        await alerts.room.setPresent('ada', true);
        await alerts.room.append('ben', 2);
        await alerts.room.setPresent('ben', false);
        await alerts.appendFor('ada', 3, [2]);
        passDelay();
        await alerts.deliverAlerts();
        expect(alerts.sent).toHaveLength(2);
        expect(alerts.sent[0].topic).toMatch(/^[0-9a-f]{32}$/u);
        expect(alerts.sent[1].topic).toBe(alerts.sent[0].topic);
    });

    it('goes out for a move that named no number, as long as that move is the last one', async () => {
        await alerts.room.setPresent('ben', false);
        await alerts.appendFor('ada', undefined, [2]);
        expect(await alerts.appendFor('ada', undefined, [2])).toMatchObject({ status: 'appended', move: { number: 2 } });
        expect(await alerts.appendFor('ada', undefined, [1])).toEqual({ status: 'refused', code: 'alert-seat-invalid' });
        passDelay();
        await alerts.deliverAlerts();
        expect(await readSignals()).toHaveLength(2);
        expect(alerts.sent.map(({ endpoint }) => endpoint)).toEqual([toDevice('ben').endpoint]);
    });

    it('is written once for a repeated request, and without the endpoint', async () => {
        await alerts.room.setPresent('ben', false);
        const command = alerts.room.command('ada', { action: 'append', listId: 'list-1', expectedNumber: 1, value: 0, alertSeats: [2] });
        const first = await alerts.room.run(command);
        expect(await alerts.room.run(command)).toEqual(first);
        const signals = await readSignals();
        expect(signals).toHaveLength(1);
        expect(signals[0].resource).not.toContain('push.apple.com');
        passDelay();
        await alerts.deliverAlerts();
        expect(alerts.sent).toHaveLength(1);
    });

    it('is written for nobody when the move names no seat, or a seat without consent, or is refused', async () => {
        await alerts.room.append('ada', 1);
        await alerts.appendFor('ben', 2, [1]);
        expect(await alerts.appendFor('ada', 3, [1])).toEqual({ status: 'refused', code: 'alert-seat-invalid' });
        expect(await alerts.appendFor('ada', 3, [2, 3])).toEqual({ status: 'refused', code: 'alert-seat-invalid' });
        expect(await alerts.appendFor('ada', 9, [2])).toEqual({ status: 'refused', code: 'number-conflict' });
        expect(await readSignals()).toEqual([]);
        expect((await alerts.room.moveLists.readPage(MOVE_LIST_ROOM, 1)).moves).toHaveLength(2);
    });
});

describe('the time the push service may keep an alert', () => {
    async function readTtlSeconds(): Promise<number> {
        await moveWhileBenIsAway();
        await alerts.deliverAlerts();
        expect(alerts.sent).toHaveLength(1);
        return alerts.sent[0].ttlSeconds;
    }

    it('ends with the room', async () => {
        const group = (await alerts.room.groups.findGroup(MOVE_LIST_ROOM))!;
        await alerts.room.groups.putGroup({ ...group, expiresAtEpochMs: Date.now() + 3_600_000 });
        const ttlSeconds = await readTtlSeconds();
        expect(ttlSeconds).toBeGreaterThan(3_500);
        expect(ttlSeconds).toBeLessThanOrEqual(3_590);
    });

    it('ends with the guest\'s seat', async () => {
        const ben = (await alerts.room.groups.findMember({ ...MOVE_LIST_ROOM, principalId: 'ben' }))!;
        const admittedAtEpochMs = Date.now() - ROOM_GUEST_LIFETIME_MS + 1_800_000;
        await alerts.room.groups.putMember({
            ...ben,
            guestLease: { admittedAtEpochMs, expiresAtEpochMs: admittedAtEpochMs + ROOM_GUEST_LIFETIME_MS }
        } as GroupMember);
        const ttlSeconds = await readTtlSeconds();
        expect(ttlSeconds).toBeGreaterThan(1_700);
        expect(ttlSeconds).toBeLessThanOrEqual(1_790);
    });
});

describe('a due alert is dropped', () => {
    it.each<readonly [string, () => Promise<object | void>]>([
        ['when the player is back', () => alerts.room.setPresent('ben', true)],
        ['when the player has moved already', async () => {
            await alerts.room.setPresent('ben', true);
            await alerts.room.append('ben', 2);
            await alerts.room.setPresent('ben', false);
        }],
        ['when the result is agreed', async () => {
            await alerts.room.setPresent('ben', true);
            await alerts.room.setPresent('ada', true);
            await alerts.room.report('ada', 1, 'draw');
            await alerts.room.report('ben', 1, 'draw');
            await alerts.room.setPresent('ben', false);
        }],
        ['when the player withdrew the consent', () => alerts.change('ben', { action: 'disable', endpoint: toDevice('ben').endpoint })],
        ['when the device has another consent now', async () => {
            await alerts.room.setPresent('ben', true);
            await alerts.enable('ben', toDevice('ben', 'B'.repeat(21) + 'A'));
            await alerts.room.setPresent('ben', false);
        }],
        ['when the device was withdrawn and enabled again', async () => {
            await alerts.change('ben', { action: 'disable', endpoint: toDevice('ben').endpoint });
            await alerts.room.setPresent('ben', true);
            await alerts.enable('ben');
            await alerts.room.setPresent('ben', false);
        }],
        ['when the player left the room', () => alerts.room.leave('ben')],
        ['when another list replaced it', async () => {
            await alerts.room.setPresent('ada', true);
            await alerts.room.report('ada', 1, 'won');
            await alerts.room.open('ada', 'list-2');
        }],
        ['when the room is archived', async () => {
            const group = (await alerts.room.groups.findGroup(MOVE_LIST_ROOM))!;
            await alerts.room.groups.putGroup({ ...group, status: 'archived', archived: group.created, deleted: null });
        }],
        ['when the room has ended', async () => {
            const group = (await alerts.room.groups.findGroup(MOVE_LIST_ROOM))!;
            await alerts.room.groups.putGroup({ ...group, expiresAtEpochMs: Date.now() - 1 });
        }],
        ['when a day has passed', async () => {
            passedMs += ROOM_TURN_ALERT_LIFETIME_MS;
        }]
    ])('%s', async (_name, change) => {
        await moveWhileBenIsAway();
        await change();
        await alerts.deliverAlerts();
        expect(alerts.sent).toEqual([]);
    });
});

/** Ben's phone drops out without closing its connection, so his session still counts as live when the alert comes due. */
describe('an alert for a player whose session still counts as live', () => {
    beforeEach(async () => {
        await alerts.appendFor('ada', 1, [2]);
        passDelay();
        await alerts.deliverAlerts();
        expect(alerts.sent).toEqual([]);
    });

    function passLease(): void {
        passedMs += SESSION_LEASE_MS;
    }

    async function readSignalStatuses(): Promise<readonly string[]> {
        const rows = await alerts.room.storage.sql<{ status: string; }[]>`
            select ri_status as status from resource_inbox where ri_topic_id = ${ROOM_TURN_ALERT_TOPIC}`;
        return rows.map(({ status }) => status);
    }

    it('waits for the end of the lease and is then sent once', async () => {
        await alerts.deliverAlerts();
        expect(alerts.sent).toEqual([]);
        passLease();
        await alerts.deliverAlerts();
        await alerts.deliverAlerts();
        expect(alerts.sent.map(({ endpoint }) => endpoint)).toEqual([toDevice('ben').endpoint]);
        expect(await readSignalStatuses()).toEqual(['COMPLETED']);
    });

    it.each<readonly [string, () => Promise<void>]>([
        ['renewed it', () => alerts.room.setPresent('ben', true)],
        ['came back with another session', () => alerts.room.reconnect('ben', 'ben-again')]
    ])('ends for good when the player %s', async (_name, stay) => {
        passedMs += SESSION_LEASE_MS / 2;
        await stay();
        passedMs += SESSION_LEASE_MS / 2;
        await alerts.deliverAlerts();
        expect(await readSignalStatuses()).toEqual(['COMPLETED']);
        passLease();
        await alerts.deliverAlerts();
        expect(alerts.sent).toEqual([]);
    });

    it('ends for good when renewals that name an old heartbeat keep the session live', async () => {
        const session = (await alerts.room.groups.findPresenceSession({ ...MOVE_LIST_ROOM, sessionId: 'ben' }))!;
        const renewAndDeliver = async () => {
            passedMs += SESSION_LEASE_MS / 2;
            await alerts.room.groups.putPresenceSession({ ...session, expiresAtEpochMs: Date.now() + SESSION_LEASE_MS });
            await alerts.deliverAlerts();
        };
        for (let waitedMs = SESSION_LEASE_MS / 2; waitedMs < MAX_GROUP_PRESENCE_LEASE_MS; waitedMs += SESSION_LEASE_MS / 2) {
            await renewAndDeliver();
            expect(await readSignalStatuses()).toEqual(['RETRY']);
        }
        await renewAndDeliver();
        await renewAndDeliver();
        expect(await readSignalStatuses()).toEqual(['COMPLETED']);
        expect(alerts.sent).toEqual([]);
    });

    it('checks everything else again after the wait', async () => {
        await alerts.change('ben', { action: 'disable', endpoint: toDevice('ben').endpoint });
        passLease();
        await alerts.deliverAlerts();
        expect(alerts.sent).toEqual([]);
        expect(await readSignalStatuses()).toEqual(['COMPLETED']);
    });
});

describe('the push provider\'s answer', () => {
    it.each([404, 410])('%i retires only the device it was about', async (status) => {
        await alerts.room.setPresent('ben', true);
        await moveWhileBenIsAway();
        await alerts.room.setPresent('ben', true);
        await alerts.enable('ben', toDevice('ben-tablet'));
        await alerts.room.setPresent('ben', false);
        alerts.providerAnswers.push(new Response(null, { status }));
        await alerts.deliverAlerts();
        expect(alerts.sent).toHaveLength(1);
        expect(await alerts.readDevices('ben')).toEqual([toDevice('ben-tablet').endpoint]);
    });

    it('that fails is asked for again, and the device stays', async () => {
        await moveWhileBenIsAway();
        alerts.providerAnswers.push(new Response(null, { status: 503 }));
        await alerts.deliverAlerts();
        expect(alerts.sent).toHaveLength(2);
        expect(await alerts.readDevices('ben')).toEqual([toDevice('ben').endpoint]);
    });

    it.each([400, 401, 413])('%i refuses the alert for good: it is asked for once and the work is finished', async (status) => {
        await moveWhileBenIsAway();
        alerts.providerAnswers.push(new Response(null, { status }));
        const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await alerts.deliverAlerts();
        expect(alerts.sent).toHaveLength(1);
        expect(await alerts.readDevices('ben')).toEqual([toDevice('ben').endpoint]);
        const [signal] = await alerts.room.storage.sql<{ status: string; kept_ms: number; }[]>`
            select ri_status as status, (extract(epoch from expire_ts - end_ts) * 1000)::int as kept_ms
            from resource_inbox where ri_topic_id = ${ROOM_TURN_ALERT_TOPIC}`;
        expect(signal).toEqual({ status: 'COMPLETED', kept_ms: 60_000 });
        expect(log.mock.calls).toEqual([[`Web Push provider refused an alert with HTTP ${status}`]]);
    });

    it.each([408, 429])('%i is asked for again', async (status) => {
        await moveWhileBenIsAway();
        alerts.providerAnswers.push(new Response(null, { status }));
        await alerts.deliverAlerts();
        expect(alerts.sent).toHaveLength(2);
    });

    it('that stays away for a whole day leaves no signal behind', async () => {
        await moveWhileBenIsAway();
        const [signal] = await alerts.room.storage.sql<{ kept_ms: string; }[]>`
            select (extract(epoch from expire_ts - created_ts) * 1000)::bigint::text as kept_ms
            from resource_inbox where ri_topic_id = ${ROOM_TURN_ALERT_TOPIC}`;
        expect(Number(signal.kept_ms)).toBe(ROOM_TURN_ALERT_LIFETIME_MS);
    });

    it('that never comes writes no endpoint to the server\'s log', async () => {
        await moveWhileBenIsAway();
        const { endpoint } = toDevice('ben');
        // What Bun's fetch throws for a redirect and for a lost connection.
        alerts.providerAnswers.push(
            Object.assign(new TypeError(`UnexpectedRedirect fetching "${endpoint}"`), { path: endpoint }),
            Object.assign(new TypeError('Unable to connect'), { code: 'ECONNREFUSED', path: endpoint })
        );
        const logged: string[] = [];
        vi.spyOn(console, 'error').mockImplementation((...line) => logged.push(inspect(line, { depth: null })));
        await alerts.deliverAlerts();
        expect(alerts.sent).toHaveLength(3);
        expect(logged).toHaveLength(2);
        expect(logged.join()).toContain('ECONNREFUSED');
        expect(logged.join()).not.toContain(endpoint);
    });
});
