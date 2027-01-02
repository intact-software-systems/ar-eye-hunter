import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';
import { withoutEventAlerts } from '@shared/api/room-events/room-event-alerts.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import { AppOutboxType } from '../app-outbox/app-outbox-type.ts';
import { installDurableDeadline, type DurableDeadlineDelivery } from '../app-outbox/install-durable-deadline.ts';
import type { GroupStateRepository } from '../group-state/persistence/group-state-repository.ts';
import type { GuardedViewPublication } from '../websocket/outbox/guarded-view-publication.ts';
import { deliverCourtAlert } from './deliver-court-alert.ts';
import type { EventWebPush } from './event-web-push.ts';
import { registerPushDeviceRetirement } from './register-push-device-retirement.ts';
import { decodeRoomEventCourtAlert, roomEventCourtAlertRoute, ROOM_EVENT_COURT_ALERT_TOPIC, type RoomEventCourtAlert } from './room-event-court-alert.ts';
import type { RoomEventRepository } from './room-event-repository.ts';

export namespace EventAlertWorker {
    export interface Dependencies {
        readonly appInbox: RallarServerAppInbox;
        readonly groups: GroupStateRepository;
        readonly repository: RoomEventRepository;
        readonly provider: EventWebPush;
        readonly nowEpochMs: () => number;
        readonly finishedRetentionMs: number;
        readonly serviceId: string;
    }
}

/** Provider calls happen after the seat commits. A terminal response retires the exact observed device via AppInbox. */
export class EventAlertWorker {
    private readonly dependencies: EventAlertWorker.Dependencies;
    private readonly retire: (alert: RoomEventCourtAlert, traceId: string) => Promise<void>;

    constructor(dependencies: EventAlertWorker.Dependencies) {
        this.dependencies = dependencies;
        this.retire = registerPushDeviceRetirement({
            appInbox: dependencies.appInbox, type: 'app:rallar-events:retire-device', route: roomEventCourtAlertRoute,
            decode: decodeRoomEventCourtAlert, prepare: (alert, traceId) => this.prepareDeviceRemoval(alert, traceId)
        });
    }

    listen(input: Pick<DurableDeadlineDelivery<RoomEventCourtAlert>, 'database' | 'outboxQueueReader'>): void {
        const { provider, repository, nowEpochMs, finishedRetentionMs } = this.dependencies;
        installDurableDeadline({ ...input, typeId: AppOutboxType.ROOM_EVENT_COURT_ALERT, topicId: ROOM_EVENT_COURT_ALERT_TOPIC,
            decode: decodeRoomEventCourtAlert, route: roomEventCourtAlertRoute, retentionMs: finishedRetentionMs, nowEpochMs,
            enqueue: (alert, traceId) => deliverCourtAlert(alert, { nowEpochMs,
                readEvent: async lobby => (await repository.read(lobby))?.value ?? null,
                canReceive: (lobby, principalId, now) => this.canReceive(lobby, principalId, now),
                send: (device, current, deadline) => provider.send(device, current, deadline),
                retireDevice: current => this.retire(current, traceId)
            }) });
    }

    private async canReceive(ref: GroupRef, principalId: string, now: number): Promise<boolean> {
        const { groups } = this.dependencies;
        const [group, member] = await Promise.all([groups.findGroup(ref), groups.findMember({ ...ref, principalId })]);
        return !!group && !!member && group.status === 'active' && member.status === 'active' &&
            (group.expiresAtEpochMs === null || group.expiresAtEpochMs > now) &&
            (!member.guestLease || roomGuestAccessMode(group, member, now) === 'room') && await groups.isTemporaryGroupAvailable(group, now);
    }

    private async prepareDeviceRemoval(alert: RoomEventCourtAlert, traceId: string): Promise<GuardedViewPublication | null> {
        const { repository, nowEpochMs, finishedRetentionMs, serviceId } = this.dependencies;
        const before = await repository.read(alert.lobby);
        if (!before) return null;
        const after = withoutEventAlerts(before.value, device => device.principalId === alert.principalId && device.revision === alert.consentRevision);
        return after === before.value ? null : repository.prepare({
            before, after: { ...after, revision: after.revision + 1 }, fences: [],
            audience: [alert.principalId], createdAtEpochMs: nowEpochMs(), retentionMs: finishedRetentionMs, serviceId, traceId
        });
    }
}
