import type { EventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import type { RallarServerAppInbox } from '../../../../rallar-server/rallar-server-app-inbox.ts';
import { AppOutboxType } from '../../../app-outbox/app-outbox-type.ts';
import { installDurableDeadline, type DurableDeadlineDelivery } from '../../../app-outbox/install-durable-deadline.ts';
import type { EventWebPush } from '../../../room-events/event-web-push.ts';
import { decodeRoomEventCourtAlert, type RoomEventCourtAlert } from '../../../room-events/room-event-court-alert.ts';
import type { GroupStateRepository } from '../../persistence/group-state-repository.ts';
import type { StoredGroupSessionReservations } from '../reservations/group-session-reservation-storage.ts';
import { registerScheduledDeviceRetirement } from './register-scheduled-device-retirement.ts';
import { SCHEDULED_SEAT_ALERT_TOPIC, scheduledSeatAlertRoute } from './scheduled-seat-alert.ts';

export interface ScheduledSeatAlertDelivery {
    readonly alert: RoomEventCourtAlert;
    readonly seats: StoredGroupSessionReservations | undefined;
    readonly now: number;
    readonly available: boolean;
    readonly retire: (alert: RoomEventCourtAlert) => Promise<void>;
    readonly send: (subscription: EventPushSubscription, deadline: number) => Promise<'accepted' | 'gone'>;
}

export async function deliverScheduledSeatAlert(
    { alert, seats, now, send, available, retire }: ScheduledSeatAlertDelivery
): Promise<void> {
    if (!available) {
        return;
    }
    const consent = seats?.alerts?.find((device) =>
        device.principalId === alert.principalId && device.revision === alert.consentRevision
    );
    const offer = seats?.waitlist?.find((row) => row.principalId === alert.principalId);
    if (
        consent && offer?.state === 'offered' && offer.revision === alert.offerRevision && offer.expiresAtEpochMs > now
    ) {
        if (await send(consent.subscription, offer.expiresAtEpochMs) === 'gone') {
            await retire(alert);
        }
    }
}

export function installScheduledSeatAlerts(
    input: Omit<DurableDeadlineDelivery<RoomEventCourtAlert>, 'enqueue'> & {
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
        decode: decodeRoomEventCourtAlert,
        enqueue: async (alert, traceId) => {
            const group = await input.groups.findGroup(alert.lobby);
            const available = !!group && group.status === 'active' &&
                (group.expiresAtEpochMs === null || group.expiresAtEpochMs > input.nowEpochMs()) &&
                await input.groups.isTemporaryGroupAvailable(group, input.nowEpochMs());
            const seats = await input.groups.findSessionReservationsEntry(alert.lobby);
            await deliverScheduledSeatAlert({
                alert,
                seats: seats?.value,
                now: input.nowEpochMs(),
                available,
                retire: async (command) => {
                    const result = await retirement.enqueue({ command, traceId });
                    if (result.left) {
                        throw new Error(result.left.message);
                    }
                },
                send: async (device, deadline) => {
                    return await input.provider.sendScheduledSeat(device, {
                        type: 'rallar-seat-ready',
                        room: alert.lobby,
                        offerRevision: alert.offerRevision,
                        tag: scheduledSeatAlertRoute(alert).resourceId.slice(-32)
                    }, deadline);
                }
            });
        }
    });
}
