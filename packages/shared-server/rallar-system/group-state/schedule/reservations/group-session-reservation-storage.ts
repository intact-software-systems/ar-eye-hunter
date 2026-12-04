import { requireExactOptionalKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeEventAlertConsent, type EventAlertConsent } from '@shared/api/room-events/room-event-alerts.ts';
import { decodePendingTransfers, type PendingGuestBookingTransfer } from './guest-booking-transfer.ts';

import type { RuntimeStateEntryValue } from '../../../../runtime-state/runtime-state-json-store.ts';
import type { JsonWireValue } from '../../../protocol/json-wire-identity.ts';
import { decodeGroupStateGroupStorageKey } from '../../persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    assertGroupRefIdentity,
    decodeStoredGroupStateKey,
    decodeStoredGroupStateValue
} from '../../persistence/group-state-persistence-contracts.ts';
import { transferableSessionPrincipals } from './group-session-waitlist.ts';
import { decodeGroupSessionReservations } from './decode-group-session-reservations.ts';
import type { GroupSessionReservations } from './group-session-reservations.ts';

export interface StoredGroupSessionReservations extends GroupRef, GroupSessionReservations {
    readonly alerts?: readonly EventAlertConsent[];
    readonly pendingTransfers?: readonly PendingGuestBookingTransfer[];
}

/** Device consent lasts only while its owner retains a booking or a live waitlist place. */
export function withScheduledDeviceConsents(
    reservations: StoredGroupSessionReservations,
    devices: readonly EventAlertConsent[] = reservations.alerts ?? []
): StoredGroupSessionReservations {
    const { alerts: previous, ...seats } = reservations;
    const eligible = new Set([
        ...seats.principalIds,
        ...(seats.waitlist ?? [])
            .filter((row) => row.state !== 'expired').map((row) => row.principalId)
    ]);
    const alerts = devices.filter((device) => eligible.has(device.principalId));
    return alerts.length ? { ...seats, alerts } : seats;
}

/** Only reservations with outstanding transfer authority persist that field. */
export function withPendingTransfers(
    reservations: StoredGroupSessionReservations,
    pendingTransfers: readonly PendingGuestBookingTransfer[]
): StoredGroupSessionReservations {
    const { pendingTransfers: previous, ...seats } = reservations;
    return pendingTransfers.length === 0 ? seats : { ...seats, pendingTransfers };
}

export const GROUP_SESSION_RESERVATIONS_NAMESPACE = 'group-state:session-reservations';

/** The physical slot, stored scope and requested room must all agree before reservations affect admission. */
export function canonicalStoredGroupSessionReservations(
    stored: RuntimeStateEntryValue<JsonWireValue>,
    expected: GroupRef
): RuntimeStateEntryValue<StoredGroupSessionReservations> {
    const ref = decodeStoredGroupStateKey(stored.entry.key, decodeGroupStateGroupStorageKey);
    assertGroupRefIdentity(ref, expected, stored.entry.key);
    const value = decodeStoredGroupStateValue({
        value: stored.value,
        ref,
        storageKey: stored.entry.key,
        decode: decodeStoredGroupSessionReservations,
        invalidValueMessage: 'Stored session reservations are invalid'
    });
    assertGroupRefIdentity(value, ref, stored.entry.key);
    return { entry: stored.entry, value };
}

function decodeStoredGroupSessionReservations(value: JsonWireValue): StoredGroupSessionReservations {
    const stored = requireRecord(value, 'Stored session reservations');
    requireExactOptionalKeys({
        value: stored,
        required: ['applicationId', 'workspaceId', 'groupId', 'scheduleRevision', 'principalIds'],
        optional: ['alerts', 'pendingTransfers', 'waitlist', 'offerWindows', 'standbyPriorityUntilEpochMs'],
        label: 'Stored session reservations'
    });
    requireString(stored.applicationId, 'Reservation application');
    requireString(stored.workspaceId, 'Reservation workspace');
    requireString(stored.groupId, 'Reservation group');
    if (stored.alerts !== undefined && !Array.isArray(stored.alerts)) {
        throw new TypeError('Expected a list of scheduled alert devices.');
    }
    const reservations = decodeGroupSessionReservations({
        ...(stored.standbyPriorityUntilEpochMs !== undefined && {standbyPriorityUntilEpochMs:stored.standbyPriorityUntilEpochMs}),
        scheduleRevision: stored.scheduleRevision,
        principalIds: stored.principalIds,
        ...(stored.waitlist !== undefined && { waitlist: stored.waitlist }),
        ...(stored.offerWindows !== undefined && { offerWindows: stored.offerWindows })
    });
    return {
        applicationId: stored.applicationId,
        workspaceId: stored.workspaceId,
        groupId: stored.groupId,
        ...reservations,
        ...(Array.isArray(stored.alerts) && { alerts: stored.alerts.map(decodeEventAlertConsent) }),
        ...(stored.pendingTransfers !== undefined &&
            {
                pendingTransfers: decodePendingTransfers(stored.pendingTransfers, transferableSessionPrincipals(reservations, -1))
            })
    };
}
