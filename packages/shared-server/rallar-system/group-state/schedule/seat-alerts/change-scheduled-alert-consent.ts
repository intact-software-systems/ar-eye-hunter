import type { GroupSessionChange } from '@shared/api/group-sessions/group-session-schedule.ts';
import { addDeviceConsent, decodeEventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { assertSupportedPushDevice } from '../../../room-events/event-web-push.ts';
import { noOp, rejected } from '../../mutation/group-mutation-result.ts';
import { computeSessionWrite, type GroupSessionMutation } from '../group-session-write.ts';
import { transferableSessionPrincipals } from '../reservations/group-session-waitlist.ts';

export function changeScheduledAlertConsent(mutation: GroupSessionMutation, input: GroupSessionChange) {
    const { command, read, facts, schedule } = mutation;
    const storedSeats = mutation.reservations.value;
    const { alerts: previous = [], ...seats } = storedSeats;
    let alerts;
    if (input.action === 'enable-seat-alerts') {
        if (!transferableSessionPrincipals(storedSeats, facts.attemptAtEpochMs).includes(mutation.principalId)) {
            return rejected({
                command,
                read,
                facts,
                rejectionCode: 'group-mutation-rejected',
                message: 'A scheduled place is required.'
            });
        }
        const device = decodeEventPushSubscription(input.subscription);
        assertSupportedPushDevice(device);
        alerts = addDeviceConsent(previous, {
            principalId: mutation.principalId,
            subscription: device,
            revision: mutation.reservations.entry.revision + 1
        });
    }
    else {
        alerts = previous.filter((device) => device.principalId !== mutation.principalId);
    }
    return jsonEquals(previous, alerts) ? noOp(command, read, facts) : computeSessionWrite(mutation, {
        schedule,
        reservations: alerts.length ? { ...seats, alerts } : seats,
        editsSchedule: false,
        intentEffects: []
    });
}
