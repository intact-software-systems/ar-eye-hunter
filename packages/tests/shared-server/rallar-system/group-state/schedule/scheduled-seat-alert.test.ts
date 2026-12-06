import { deliverScheduledSeatAlert } from '@shared-server/rallar-system/group-state/schedule/seat-alerts/deliver-scheduled-seat-alert.ts';
import { computeScheduledSeatAlertSignals } from '@shared-server/rallar-system/group-state/schedule/seat-alerts/scheduled-seat-alert.ts';
import { expect, it } from 'vitest';

const room = { applicationId: 'club', workspaceId: 'weekly', groupId: 'date-1' };
const consent = {
    principalId: 'guest',
    revision: 7,
    subscription: {
        endpoint: 'https://web.push.apple.com/test',
        p256dh: 'B' + 'A'.repeat(86),
        auth: 'A'.repeat(22)
    }
};
const before = { ...room, principalIds: [], scheduleRevision: 1, alerts: [consent] };
const after = { ...before, waitlist: [{ state: 'offered' as const, principalId: 'guest', expiresAtEpochMs: 300, revision: 8 }] };
const signal = { lobby: room, principalId: 'guest', consentRevision: 7, offerRevision: 8, dueAtEpochMs: 100 };
const facts = { serviceId: 'test', traceId: 'test', createdAtEpochMs: 100 };

it('queues one redacted wake for the newly offered seat and rechecks both consent and offer before delivery', async () => {
    const wake = computeScheduledSeatAlertSignals(before, after, facts);
    expect(wake).toHaveLength(1);
    expect(JSON.stringify(wake)).not.toContain('push.apple.com');
    expect(computeScheduledSeatAlertSignals(after, after, facts)).toEqual([]);
    const notifications: { endpoint: string; expiresAt: number; }[] = [];
    const delivery = {
        alert: signal,
        seats: after,
        now: 299,
        available: true,
        send: async ({ endpoint }: typeof consent.subscription, expiresAt: number) => {
            notifications.push({ endpoint, expiresAt });
            return 'accepted' as const;
        },
        retire: async () => {
            throw new Error('An accepted device remains subscribed.');
        }
    };
    const expectedNotification = { endpoint: consent.subscription.endpoint, expiresAt: 300 };
    await deliverScheduledSeatAlert(delivery);
    expect(notifications).toEqual([expectedNotification]);
    await deliverScheduledSeatAlert({ ...delivery, now: 300 });
    await deliverScheduledSeatAlert({ ...delivery, seats: { ...after, alerts: [] } });
    await deliverScheduledSeatAlert({ ...delivery, seats: { ...after, waitlist: [] } });
    expect(notifications).toEqual([expectedNotification]);
});

it('drops a delayed push after retirement or transfer and retires only the provider-rejected device', async () => {
    const sibling = { ...consent, revision: 9, subscription: { ...consent.subscription, endpoint: 'https://web.push.apple.com/second' } };
    let devices = [consent, sibling];
    const delivery = {
        alert: signal,
        seats: { ...after, alerts: devices },
        now: 200,
        available: false,
        send: async () => 'gone' as const,
        retire: async (alert: typeof signal) => {
            devices = devices.filter((device) => device.principalId !== alert.principalId || device.revision !== alert.consentRevision);
        }
    };
    await deliverScheduledSeatAlert(delivery);
    await deliverScheduledSeatAlert({
        ...delivery,
        available: true,
        seats: { ...delivery.seats, waitlist: [{ ...after.waitlist[0]!, principalId: 'receiver' }] }
    });
    expect(devices).toEqual([consent, sibling]);
    await deliverScheduledSeatAlert({ ...delivery, available: true });
    expect(devices).toEqual([sibling]);
});

it('distinguishes the once-per-opening prompt from the subsequent exclusive seat offer', async () => {
    const invited = { ...before, waitlist: [{ principalId: 'guest', state: 'standby-invited' as const }] };
    const offered = { ...before, waitlist: [{ principalId: 'guest', state: 'standby-offered' as const, revision: 8, expiresAtEpochMs: 300 }] };
    const opening = computeScheduledSeatAlertSignals(before, invited, facts);
    expect(opening).toHaveLength(1);
    expect(computeScheduledSeatAlertSignals(invited, invited, facts)).toHaveLength(0);
    expect(computeScheduledSeatAlertSignals(invited, offered, facts)).toHaveLength(1);
    const sent: number[] = [];
    const delivery = {
        alert: { ...signal, opening: true as const, offerRevision: invited.scheduleRevision },
        seats: invited, now: 180, openingExpiresAt: 240, available: true,
        retire: async () => {}, send: async (_device: typeof consent.subscription, deadline: number) => {
            sent.push(deadline);
            return 'accepted' as const;
        }
    };
    await deliverScheduledSeatAlert(delivery);
    await deliverScheduledSeatAlert({ ...delivery, seats: offered });
    await deliverScheduledSeatAlert({ ...delivery, now: 240 });
    expect(sent).toEqual([240]);
});
