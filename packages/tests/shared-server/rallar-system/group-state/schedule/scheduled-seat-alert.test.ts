import { expect, it, vi } from 'vitest';
import { computeScheduledSeatAlertSignals, deliverScheduledSeatAlert } from '@shared-server/rallar-system/group-state/schedule/scheduled-seat-alert.ts';

const room = { applicationId: 'club', workspaceId: 'weekly', groupId: 'date-1' };
const consent = { principalId: 'guest', revision: 7, subscription: {
    endpoint: 'https://web.push.apple.com/test', p256dh: 'B' + 'A'.repeat(86), auth: 'A'.repeat(22)
} };
const before = { ...room, principalIds: [], scheduleRevision: 1, alerts: [consent] };
const after = { ...before, waitlist: [{ state: 'offered' as const, principalId: 'guest', expiresAtEpochMs: 300, revision: 8 }] };
const signal = { lobby: room, principalId: 'guest', consentRevision: 7, offerRevision: 8, dueAtEpochMs: 100 };
const facts = { serviceId: 'test', traceId: 'test', createdAtEpochMs: 100 };

it('queues one redacted wake for the newly offered seat and rechecks both consent and offer before delivery', async () => {
    const wake = computeScheduledSeatAlertSignals(before, after, facts);
    expect(wake).toHaveLength(1);
    expect(JSON.stringify(wake)).not.toContain('push.apple.com');
    expect(computeScheduledSeatAlertSignals(after, after, facts)).toEqual([]);
    const send = vi.fn(async () => {});
    await deliverScheduledSeatAlert(signal, after, 299, send);
    expect(send).toHaveBeenCalledTimes(1);
    await deliverScheduledSeatAlert(signal, after, 300, send);
    await deliverScheduledSeatAlert(signal, { ...after, alerts: [] }, 299, send);
    await deliverScheduledSeatAlert(signal, { ...after, waitlist: [] }, 299, send);
    expect(send).toHaveBeenCalledTimes(1);
});
