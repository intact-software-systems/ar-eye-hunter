import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { RallarServerAppInbox } from '../../../../rallar-server/rallar-server-app-inbox.ts';
import { encodeRuntimeStateJsonValue } from '../../../../runtime-state/runtime-state-json-store.ts';
import { decodeJsonWireValue } from '../../../protocol/json-wire-identity.ts';
import { decodeRoomEventCourtAlert, type RoomEventCourtAlert } from '../../../room-events/room-event-court-alert.ts';
import {
    computeGuardedViewPublication,
    writeGuardedViewPublication
} from '../../../websocket/outbox/guarded-view-publication.ts';
import type { GroupStateRepository } from '../../persistence/group-state-repository.ts';
import { GROUP_SESSION_RESERVATIONS_NAMESPACE } from '../reservations/group-session-reservation-storage.ts';
import { scheduledSeatAlertRoute } from './scheduled-seat-alert.ts';

/** A provider's terminal response can retire only the consent revision used for that send. */
export function registerScheduledDeviceRetirement(appInbox: RallarServerAppInbox, groups: GroupStateRepository) {
    return appInbox.register<RoomEventCourtAlert, RoomEventCourtAlert>({
        type: 'app:rallar-session:retire-device',
        decodeEnvelope: ({ data }) => decodeRoomEventCourtAlert(data),
        encodeEnvelope: (command) => ({ data: decodeJsonWireValue(command, 'Scheduled device retirement') }),
        toBinding: scheduledSeatAlertRoute,
        toLogicalCommand: (command) => decodeJsonWireValue(command, 'Scheduled device retirement'),
        materialize: (command) => command,
        encodeResult: (result) => decodeJsonWireValue(result, 'Retired scheduled device'),
        decodeResult: (value, command) => {
            const result = decodeRoomEventCourtAlert(value);
            if (!jsonEquals(result, command)) {
                throw new TypeError('Scheduled device retirement differs from its receipt.');
            }
            return result;
        },
        writeQueuedCommand: async (alert, context) => {
            const current = await groups.findSessionReservationsEntry(alert.lobby);
            const previous = current?.value.alerts ?? [];
            const alerts = previous.filter((device) =>
                device.principalId !== alert.principalId || device.revision !== alert.consentRevision
            );
            if (!current || previous.length === alerts.length) {
                return await appInbox.commit(context, alert, async () => {});
            }
            const { alerts: _previous, ...seats } = current.value;
            const storage = computeGuardedViewPublication({
                guard: {
                    operation: 'update',
                    namespace: GROUP_SESSION_RESERVATIONS_NAMESPACE,
                    key: current.entry.key,
                    expectedRevision: current.entry.revision,
                    expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
                    value: encodeRuntimeStateJsonValue(alerts.length ? { ...seats, alerts } : seats)
                },
                effects: []
            }, []);
            return await appInbox.commit(context, alert, (tx) => writeGuardedViewPublication(tx, storage));
        }
    });
}
