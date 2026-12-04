import type { EventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import type { RallarServerAppInbox } from '../../../../rallar-server/rallar-server-app-inbox.ts';
import { AppOutboxType } from '../../../app-outbox/app-outbox-type.ts';
import { installDurableDeadline, type DurableDeadlineDelivery } from '../../../app-outbox/install-durable-deadline.ts';
import type { EventWebPush } from '../../../room-events/event-web-push.ts';
import type { GroupStateRepository } from '../../persistence/group-state-repository.ts';
import type { StoredGroupSessionReservations } from '../reservations/group-session-reservation-storage.ts';
import { registerScheduledDeviceRetirement } from './register-scheduled-device-retirement.ts';
import { decodeScheduledSeatAlert, SCHEDULED_SEAT_ALERT_TOPIC, scheduledSeatAlertRoute, type ScheduledSeatAlert } from './scheduled-seat-alert.ts';

export interface ScheduledSeatAlertDelivery {
    readonly alert: ScheduledSeatAlert;
    readonly seats: StoredGroupSessionReservations | undefined;
    readonly now: number;
    readonly openingExpiresAt?: number;
    readonly available: boolean;
    readonly retire: (alert: ScheduledSeatAlert) => Promise<void>;
    readonly send: (subscription: EventPushSubscription, deadline: number) => Promise<'accepted' | 'gone'>;
}

export async function deliverScheduledSeatAlert(
    { alert, seats, now, send, available, retire, openingExpiresAt }: ScheduledSeatAlertDelivery
): Promise<void> {
    if (!available) {
        return;
    }
    const consent = seats?.alerts?.find((device) =>
        device.principalId === alert.principalId && device.revision === alert.consentRevision
    );
    const offer = seats?.waitlist?.find((row) => row.principalId === alert.principalId);
    if (!consent || !offer || (offer.eligibleUntilEpochMs ?? Infinity) <= now) return;
    const deadline = alert.opening
        ? offer.state === 'standby-invited' && seats?.scheduleRevision === alert.offerRevision && openingExpiresAt
        : (offer.state === 'offered' || offer.state === 'standby-offered') &&
            offer.revision === alert.offerRevision && offer.expiresAtEpochMs;
    if (deadline && deadline > now && await send(consent.subscription, deadline) === 'gone') await retire(alert);
}

export function installScheduledSeatAlerts(
    input: Omit<DurableDeadlineDelivery<ScheduledSeatAlert>, 'enqueue'> & {
        readonly appInbox: RallarServerAppInbox;
        readonly groups: GroupStateRepository;
        readonly provider: EventWebPush;
    }
): void {
    const retirement = registerScheduledDeviceRetirement(input.appInbox, input.groups);
    installDurableDeadline({
        ...input,
        typeId: AppOutboxType.GROUP_SESSION_SEAT_ALERT,
        topicId: SCHEDULED_SEAT_ALERT_TOPIC,
        route: scheduledSeatAlertRoute,
        decode: decodeScheduledSeatAlert,
        enqueue: async (alert, traceId) => {
            const group = await input.groups.findGroup(alert.lobby);
            const available = !!group && group.status === 'active' &&
                (group.expiresAtEpochMs === null || group.expiresAtEpochMs > input.nowEpochMs()) &&
                await input.groups.isTemporaryGroupAvailable(group, input.nowEpochMs());
            const now = input.nowEpochMs();
            const seats = await input.groups.findSessionReservationsEntry(alert.lobby);
            await deliverScheduledSeatAlert({
                alert,
                seats: seats?.value,
                now,
                openingExpiresAt: group?.expiresAtEpochMs ?? now + 86_400_000,
                available,
                retire: async (command) => {
                    const result = await retirement.enqueue({ command, traceId });
                    if (result.left) {
                        throw new Error(result.left.message);
                    }
                },
                send: async (device, deadline) => {
                    const identity = { room: alert.lobby, tag: scheduledSeatAlertRoute(alert).resourceId.slice(-32) };
                    return input.provider.sendScheduledSeat(device, alert.opening
                        ? { ...identity, type: 'rallar-standby-open' }
                        : { ...identity, type: 'rallar-seat-ready', offerRevision: alert.offerRevision }, deadline);
                }
            });
        }
    });
}
