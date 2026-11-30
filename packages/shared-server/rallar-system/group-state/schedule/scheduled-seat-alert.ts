import type { GroupStateRepository } from '../persistence/group-state-repository.ts';
import { decodeRoomEventCourtAlert } from '../../room-events/room-event-court-alert.ts';
import type { EventWebPush } from '../../room-events/event-web-push.ts';
import { installDurableDeadline, type DurableDeadlineDelivery } from '../../app-outbox/install-durable-deadline.ts';
import type { EventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import { computeAppOutboxSignal } from '../../app-outbox/compute-app-outbox-signal.ts';
import { AppOutboxType } from '../../app-outbox/app-outbox-type.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import type { RoomEventCourtAlert } from '../../room-events/room-event-court-alert.ts';
import { groupStateGroupStorageKey } from '../persistence/aggregate/group-aggregate-storage-keys.ts';
import type { StoredGroupSessionReservations } from './group-session-reservation-storage.ts';

export const SCHEDULED_SEAT_ALERT_TOPIC = 'group-session.seat-alert';

export function scheduledSeatAlertRoute(alert: RoomEventCourtAlert) {
    return toAppQueueKey({ topicId: SCHEDULED_SEAT_ALERT_TOPIC, contextId: groupStateGroupStorageKey(alert.lobby),
        resourceId: computeSha256CanonicalJson([alert.lobby, alert.principalId, alert.consentRevision, alert.offerRevision]) });
}

export function computeScheduledSeatAlertSignals(before: StoredGroupSessionReservations | undefined, after: StoredGroupSessionReservations,
    facts: { readonly serviceId: string; readonly traceId: string; readonly createdAtEpochMs: number }) {
    return (after.alerts ?? []).flatMap(consent => {
        const offer = after.waitlist?.find(row => row.principalId === consent.principalId);
        if (offer?.state !== 'offered') return [];
        const previous = before?.waitlist?.find(row => row.principalId === consent.principalId);
        if (previous?.state === 'offered' && previous.revision === offer.revision &&
            before?.alerts?.some(device => device.revision === consent.revision && device.principalId === consent.principalId)) return [];
        const { applicationId, workspaceId, groupId } = after;
        const alert = { lobby: { applicationId, workspaceId, groupId }, principalId: consent.principalId,
            consentRevision: consent.revision, offerRevision: offer.revision, dueAtEpochMs: facts.createdAtEpochMs };
        return [computeAppOutboxSignal({ ...facts, ...scheduledSeatAlertRoute(alert), typeId: AppOutboxType.GROUP_SESSION_SEAT_ALERT,
            resource: JSON.stringify(alert), dueAtEpochMs: facts.createdAtEpochMs, expiresAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP })];
    });
}

export async function deliverScheduledSeatAlert(alert: RoomEventCourtAlert, seats: StoredGroupSessionReservations | undefined, now: number,
    send: (subscription: EventPushSubscription, deadline: number) => Promise<void>): Promise<void> {
    const consent = seats?.alerts?.find(device => device.principalId === alert.principalId && device.revision === alert.consentRevision);
    const offer = seats?.waitlist?.find(row => row.principalId === alert.principalId);
    if (consent && offer?.state === 'offered' && offer.revision === alert.offerRevision && offer.expiresAtEpochMs > now) {
        await send(consent.subscription, offer.expiresAtEpochMs);
    }
}

export function installScheduledSeatAlerts(input: Omit<DurableDeadlineDelivery<RoomEventCourtAlert>, 'enqueue'> & {
    readonly groups: GroupStateRepository; readonly provider: EventWebPush
}): void {
    installDurableDeadline({ ...input, typeId: AppOutboxType.GROUP_SESSION_SEAT_ALERT, topicId: SCHEDULED_SEAT_ALERT_TOPIC,
        route: scheduledSeatAlertRoute, decode: decodeRoomEventCourtAlert, enqueue: async alert => {
            const seats = await input.groups.findSessionReservationsEntry(alert.lobby);
            await deliverScheduledSeatAlert(alert, seats?.value, input.nowEpochMs(), async (device, deadline) => {
                await input.provider.sendScheduledSeat(device, { type: 'rallar-seat-ready', room: alert.lobby,
                    offerRevision: alert.offerRevision, tag: scheduledSeatAlertRoute(alert).resourceId.slice(-32) }, deadline);
            });
        } });
}
