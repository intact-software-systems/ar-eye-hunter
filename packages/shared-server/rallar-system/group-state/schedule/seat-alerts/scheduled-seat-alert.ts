import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import { AppOutboxType } from '../../../app-outbox/app-outbox-type.ts';
import { computeAppOutboxSignal } from '../../../app-outbox/compute-app-outbox-signal.ts';
import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import type { RoomEventCourtAlert } from '../../../room-events/room-event-court-alert.ts';
import { groupStateGroupStorageKey } from '../../persistence/aggregate/group-aggregate-storage-keys.ts';
import type { StoredGroupSessionReservations } from '../reservations/group-session-reservation-storage.ts';

export const SCHEDULED_SEAT_ALERT_TOPIC = 'group-session.seat-alert';

export function scheduledSeatAlertRoute(alert: RoomEventCourtAlert) {
    return toAppQueueKey({
        topicId: SCHEDULED_SEAT_ALERT_TOPIC,
        contextId: groupStateGroupStorageKey(alert.lobby),
        resourceId: computeSha256CanonicalJson([
            alert.lobby,
            alert.principalId,
            alert.consentRevision,
            alert.offerRevision
        ])
    });
}

export function computeScheduledSeatAlertSignals(
    before: StoredGroupSessionReservations | undefined,
    after: StoredGroupSessionReservations,
    facts: { readonly serviceId: string; readonly traceId: string; readonly createdAtEpochMs: number; }
) {
    return (after.alerts ?? []).flatMap((consent) => {
        const offer = after.waitlist?.find((row) => row.principalId === consent.principalId);
        if (offer?.state !== 'offered') {
            return [];
        }
        const previous = before?.waitlist?.find((row) => row.principalId === consent.principalId);
        if (
            previous?.state === 'offered' && previous.revision === offer.revision &&
            before?.alerts?.some((device) =>
                device.revision === consent.revision && device.principalId === consent.principalId
            )
        ) {
            return [];
        }
        const { applicationId, workspaceId, groupId } = after;
        const alert = {
            lobby: { applicationId, workspaceId, groupId },
            principalId: consent.principalId,
            consentRevision: consent.revision,
            offerRevision: offer.revision,
            dueAtEpochMs: facts.createdAtEpochMs
        };
        return [
            computeAppOutboxSignal({
                ...facts,
                ...scheduledSeatAlertRoute(alert),
                typeId: AppOutboxType.GROUP_SESSION_SEAT_ALERT,
                resource: JSON.stringify(alert),
                dueAtEpochMs: facts.createdAtEpochMs,
                expiresAtEpochMs: NEVER_EXPIRE_AT_TIMESTAMP
            })
        ];
    });
}
