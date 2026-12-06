import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import { AppOutboxType } from '../../../app-outbox/app-outbox-type.ts';
import { computeAppOutboxSignal } from '../../../app-outbox/compute-app-outbox-signal.ts';
import { computeSha256CanonicalJson } from '../../../protocol/compute-sha256-canonical-json.ts';
import { requireRecord } from '@shared/api/exact-object-decoding.ts';
import { decodeRoomEventCourtAlert, type RoomEventCourtAlert } from '../../../room-events/room-event-court-alert.ts';
import { groupStateGroupStorageKey } from '../../persistence/aggregate/group-aggregate-storage-keys.ts';
import type { StoredGroupSessionReservations } from '../reservations/group-session-reservation-storage.ts';

export const SCHEDULED_SEAT_ALERT_TOPIC = 'group-session.seat-alert';

export interface ScheduledSeatAlert extends RoomEventCourtAlert {
    readonly opening?: true;
}

export function decodeScheduledSeatAlert(value: unknown): ScheduledSeatAlert {
    const { opening, ...fields } = requireRecord(value, 'Scheduled alert');
    if (opening !== undefined && opening !== true) throw new TypeError('Invalid standby opening alert.');
    return { ...decodeRoomEventCourtAlert(fields), ...(opening && { opening }) };
}

export function scheduledSeatAlertRoute(alert: ScheduledSeatAlert) {
    return toAppQueueKey({
        topicId: SCHEDULED_SEAT_ALERT_TOPIC,
        contextId: groupStateGroupStorageKey(alert.lobby),
        resourceId: computeSha256CanonicalJson([
            alert.lobby,
            alert.principalId,
            alert.consentRevision,
            alert.offerRevision, ...(alert.opening ? ['opening'] : [])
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
        const opening = offer?.state === 'standby-invited';
        if (!opening && offer?.state !== 'offered' && offer?.state !== 'standby-offered') {
            return [];
        }
        const revision = 'revision' in offer ? offer.revision : after.scheduleRevision;
        const previous = before?.waitlist?.find((row) => row.principalId === consent.principalId);
        if (
            previous?.state === offer.state &&
            (opening ? before?.scheduleRevision === after.scheduleRevision :
                (previous.state === 'offered' || previous.state === 'standby-offered') && previous.revision === revision) &&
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
            offerRevision: revision,
            ...(opening && { opening: true as const }),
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
