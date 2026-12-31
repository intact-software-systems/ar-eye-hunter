import { requireExactKeys, requirePositiveInteger, requireRecord } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeRoomEvent } from '@shared/api/room-events/decode-room-event.ts';
import { changeRoomEvent, createRoomEvent, type RoomEvent } from '@shared/api/room-events/room-event.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import type { AppInboxMessageContext } from '../app-inbox/app-inbox-contracts.ts';
import { writeAppOutboxInserts } from '../app-outbox/app-outbox-insert.ts';
import { AppOutboxType } from '../app-outbox/app-outbox-type.ts';
import { installDurableDeadline, type DurableDeadlineDelivery } from '../app-outbox/install-durable-deadline.ts';
import { GroupMutationAuthorizationError } from '../group-state/group-mutation-authority.ts';
import { remainingAuthorityFences } from '../group-state/mutation/write/remaining-authority-fences.ts';
import { groupStateUpdateGroupDescriptor } from '../group-state/persistence/aggregate/group-aggregate-write-descriptors.ts';
import { computeArchivePresenceFences } from '../group-state/retention/compute-group-retention-write.ts';
import { writeMatchmakingSettlement } from '../matchmaking/compute-matchmaking-mutation.ts';
import { recordMatchmakingOutcomes } from '../matchmaking/record-matchmaking-outcomes.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import { decodeJsonWireValue } from '../protocol/json-wire-identity.ts';
import { writeGuardedViewPublication } from '../websocket/outbox/guarded-view-publication.ts';
import { EventAlertWorker } from './event-alert-worker.ts';
import { validateEventAlertConsent, type EventWebPush } from './event-web-push.ts';
import type { EventRoomAccessEffects } from './group-access/event-room-access-effects.ts';
import { decodeGuestEventCreation, type GuestEventCreation } from './guest-event-creation.ts';
import {
    bindMatchedEvent,
    prepareEventHandoff,
    readMatchedEvent,
    type EventMatchDependencies,
    type MatchedEvent
} from './invitations/matched-event.ts';
import { CourtExchange, type CourtDeployments } from './launch/court-exchange.ts';
import { nextEventForPlayer, observeRecovery } from './organizer-recovery/compute-organizer-recovery-change.ts';
import { readOrganizerRoster, readPrivateEvent } from './read-private-event.ts';
import { readRoomEventLifetime } from './read-room-event-lifetime.ts';
import { RoomEventAuthority } from './room-event-authority.ts';
import { decodeRoomEventMutation, type RoomEventActor, type RoomEventMutation } from './room-event-command.ts';
import {
    decodeRoomEventDeadline,
    ROOM_EVENT_DEADLINE_TOPIC,
    roomEventDeadlineRoute,
    roomEventSignal,
    type RoomEventDeadline
} from './room-event-deadline.ts';
import { RoomEventRepository } from './room-event-repository.ts';

function idleEventFences(lifetime: Awaited<ReturnType<typeof readRoomEventLifetime>>, nowEpochMs: number) {
    const fences: RuntimeStateGuardedBatchEffect[] = [];
    for (const { ref, authority } of lifetime.rooms) {
        const stored = authority.group;
        if (!stored) {
            throw new TypeError('An active event is missing a room.');
        }
        fences.push({
            effectId: 'event-room:' + ref.groupId,
            ...groupStateUpdateGroupDescriptor(stored.value, stored.entry.revision)
        }, ...computeArchivePresenceFences(authority, ref, nowEpochMs));
    }

    return fences;
}

export namespace TemporaryEventService {
    export interface Dependencies extends RoomEventAuthority.Dependencies {
        readonly appInbox: RallarServerAppInbox;
        readonly webPush?: EventWebPush;
        readonly eventMatches?: EventMatchDependencies;
        readonly courtDeployments?: CourtDeployments;
        readonly runtime: Pick<RuntimeStateRepositoryLike, 'findEntry'>;
        readonly roomAccess: Pick<EventRoomAccessEffects, 'prepare' | 'write'>;
        readonly nowEpochMs: () => number;
    }
    export interface Config {
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
        readonly organizerIds: readonly string[];
        readonly handoverWindowMs: number;
        readonly organizerIdsByApplication?: Readonly<Record<string, readonly string[]>>;
    }
    export interface Result {
        readonly revision: number;
    }
}

export interface EventTransition {
    readonly validBeforeEpochMs?: number;
    readonly match?: MatchedEvent | null;
    readonly guestCreation?: GuestEventCreation;
    readonly before: RuntimeStateEntryValue<RoomEvent> | null;
    readonly after: RoomEvent;
    readonly actor: RoomEventActor | null;
    readonly command: RoomEvent.Command;
    readonly authority: RoomEventAuthority.Verified;
    readonly requestId: string;
    readonly traceId: string;
    readonly nowEpochMs: number;
    readonly guestTransport?: RoomEventMutation['guestTransport'];
}

/** One event guard serializes party consent and court allocation. Room membership changes and wakes share its commit. */
export class TemporaryEventService {
    readonly exchange?: CourtExchange;
    readonly pushPublicKey: string | null;
    private readonly alertWorker: EventAlertWorker | undefined;
    readonly createGuest: RallarServerAppInbox.Operation<GuestEventCreation, TemporaryEventService.Result>;
    readonly mutate: RallarServerAppInbox.Operation<RoomEventMutation, TemporaryEventService.Result>;
    private readonly expire: RallarServerAppInbox.Operation<RoomEventDeadline, RoomEventDeadline>;
    private readonly dependencies: TemporaryEventService.Dependencies;
    private readonly config: TemporaryEventService.Config;
    private readonly repository: RoomEventRepository;
    private readonly authority: RoomEventAuthority;

    constructor(dependencies: TemporaryEventService.Dependencies, config: TemporaryEventService.Config) {
        this.dependencies = dependencies;
        this.config = config;
        this.repository = new RoomEventRepository(dependencies.runtime);
        this.pushPublicKey = dependencies.webPush?.publicKey ?? null;
        if (dependencies.webPush) {
            this.alertWorker = new EventAlertWorker({
                ...dependencies,
                ...config,
                repository: this.repository,
                provider: dependencies.webPush
            });
        }
        this.authority = new RoomEventAuthority(dependencies, config.organizerIds, config.organizerIdsByApplication);
        this.createGuest = dependencies.appInbox.register({
            type: 'app:rallar-events:guest-create',
            decodeEnvelope: ({ data }) => decodeGuestEventCreation(data),
            encodeEnvelope: (command) => ({ data: decodeJsonWireValue(command, 'Guest event creation') }),
            toBinding: (command) => ({
                contextId: computeSha256CanonicalJson({ lobby: command.roomRef, principalId: command.principalId }),
                resourceId: command.requestId
            }),
            toLogicalCommand: (command) => decodeJsonWireValue(command, 'Guest event creation'),
            materialize: (command) => command,
            encodeResult: (result) => ({ revision: result.revision }),
            decodeResult: decodeEventResult,
            writeQueuedCommand: (creation, context) => this.createGuestEvent(creation, context)
        });
        this.mutate = dependencies.appInbox.register({
            type: 'app:rallar-events:mutate',
            decodeEnvelope: ({ data }) => decodeRoomEventMutation(data),
            encodeEnvelope: (command) => ({ data: decodeJsonWireValue(command, 'Room event operation') }),
            toBinding: (command) => ({
                contextId: computeSha256CanonicalJson({ lobby: command.lobby, principalId: command.principalId }),
                resourceId: command.requestId
            }),
            toLogicalCommand: (command) => decodeJsonWireValue(command, 'Room event operation'),
            materialize: (command) => command,
            encodeResult: (result) => ({ revision: result.revision }),
            decodeResult: decodeEventResult,
            writeQueuedCommand: (command, context) => this.writeQueuedCommand(command, context)
        });
        this.expire = this.registerExpiry();
        if (dependencies.courtDeployments) {
            this.exchange = new CourtExchange({
                ...dependencies.courtDeployments,
                appInbox: dependencies.appInbox,
                nowEpochMs: dependencies.nowEpochMs,
                authority: this.authority,
                repository: this.repository,
                commit: this.commit.bind(this),
                decodeResult: decodeEventResult
            });
        }
    }

    private registerExpiry(): RallarServerAppInbox.Operation<RoomEventDeadline, RoomEventDeadline> {
        return this.dependencies.appInbox.register({
            type: 'app:rallar-events:deadline',
            decodeEnvelope: ({ data }) => decodeRoomEventDeadline(data),
            encodeEnvelope: (command) => ({ data: decodeJsonWireValue(command, 'Room event deadline') }),
            toBinding: (command) => ({
                contextId: computeSha256CanonicalJson(command.lobby),
                resourceId: roomEventDeadlineRoute(command).resourceId
            }),
            toLogicalCommand: (command) => decodeJsonWireValue(command, 'Room event deadline'),
            materialize: (command) => command,
            encodeResult: (result) => decodeJsonWireValue(result, 'Room event deadline'),
            decodeResult: (value, command) => {
                const result = decodeRoomEventDeadline(value);
                if (!jsonEquals(result, command)) {
                    throw new TypeError('Room event deadline result differs from its command.');
                }
                return result;
            },
            writeQueuedCommand: (deadline, context) => this.settle(deadline, context)
        });
    }

    listen(input: Pick<DurableDeadlineDelivery<RoomEventDeadline>, 'database' | 'outboxQueueReader'>): void {
        this.alertWorker?.listen(input);
        installDurableDeadline({
            ...input,
            typeId: AppOutboxType.ROOM_EVENT_DEADLINE,
            topicId: ROOM_EVENT_DEADLINE_TOPIC,
            retentionMs: this.config.finishedRetentionMs,
            nowEpochMs: this.dependencies.nowEpochMs,
            route: roomEventDeadlineRoute,
            decode: decodeRoomEventDeadline,
            enqueue: async (command, traceId) => {
                const admitted = await this.expire.enqueue({ command, traceId });
                if (admitted.left) {
                    throw new Error(admitted.left.message);
                }
            }
        });
    }

    async read(lobby: GroupRef, actor: RoomEventActor): Promise<RoomEvent.View | null> {
        const policy = this.dependencies.courtDeployments?.policies[lobby.applicationId];
        return await readPrivateEvent({
            courtDestinations: policy?.workspaceId === lobby.workspaceId ? policy.courtDestinations ?? [] : [],
            lobby,
            actor,
            repository: this.repository,
            authority: this.authority,
            nowEpochMs: this.dependencies.nowEpochMs,
            settle: this.expire
        });
    }

    async guestTransferred(lobby: GroupRef, principalId: string): Promise<boolean> {
        const event = await this.repository.read(lobby);
        return event?.value.transferred?.includes(principalId) === true;
    }

    async readOrganizer(lobby: GroupRef, actor: RoomEventActor): Promise<RoomEvent.OrganizerView> {
        return await readOrganizerRoster({
            lobby,
            actor,
            repository: this.repository,
            authority: this.authority,
            nowEpochMs: this.dependencies.nowEpochMs
        });
    }

    private async createGuestEvent(
        creation: GuestEventCreation,
        context: AppInboxMessageContext<TemporaryEventService.Result>
    ) {
        const nowEpochMs = this.dependencies.nowEpochMs();
        const command = {
            action: 'create' as const,
            courts: creation.courts,
            closesAt: nowEpochMs + creation.lifetimeMs,
            emptyReturnWindowMs: creation.emptyReturnWindowMs,
            organizerRecovery: {}
        };
        const match = await readMatchedEvent(this.dependencies.eventMatches, creation, nowEpochMs);
        const after = bindMatchedEvent(
            createRoomEvent({
                lobby: creation.roomRef,
                organizerId: creation.principalId,
                command,
                nowEpochMs,
                guestHosted: true
            }),
            match
        );
        return await this.commit(
            {
                before: null,
                after,
                command,
                match,
                guestCreation: creation,
                nowEpochMs,
                requestId: creation.requestId,
                actor: { principalId: creation.principalId, sessionId: creation.guestTransport.sessionId },
                traceId: context.message.id.traceId,
                authority: { audience: [creation.principalId], fences: [] }
            },
            context,
            { revision: after.revision }
        );
    }

    private async writeQueuedCommand(
        input: RoomEventMutation,
        context: AppInboxMessageContext<TemporaryEventService.Result>
    ) {
        const before = await this.repository.read(input.lobby);
        const nowEpochMs = this.dependencies.nowEpochMs();
        const authority = await this.authority.readMutation(input, before?.value ?? null, nowEpochMs);
        validateEventAlertConsent(input.command, this.dependencies.webPush);
        if (input.command.action === 'claim' && !!authority.guestLease !== !!input.guestTransport) {
            throw new TypeError('A guest claiming a court must bind its own court session.');
        }
        const observation = before && await this.authority.recovery(before.value, nowEpochMs, input);
        if (input.command.action === 'claim-organizer' && observation?.claim !== input.command.lossId) {
            throw new GroupMutationAuthorizationError('Organizer recovery is no longer available to this session.');
        }
        const current = before && observeRecovery(before.value, observation);
        let after = nextEventForPlayer({
            before: current,
            input,
            nowEpochMs,
            handoverWindowMs: this.config.handoverWindowMs
        });
        if (before && current !== before.value && after === current) {
            after = { ...after, revision: before.value.revision + 1 };
        }
        if (before && after.organizerRecovery && before.value.organizerId !== after.organizerId) {
            after = { ...after, organizerWakeAt: nowEpochMs };
        }
        const verified = observation
            ? { ...authority, fences: [...authority.fences, ...observation.fences] }
            : authority;
        const result = { revision: after.revision };
        if (after === before?.value) {
            return await this.dependencies.appInbox.commit(context, result, async () => {});
        }
        return await this.commit(
            {
                before,
                after,
                actor: input,
                command: input.command,
                authority: verified,
                requestId: input.requestId,
                traceId: context.message.id.traceId,
                nowEpochMs,
                guestTransport: input.guestTransport
            },
            context,
            result
        );
    }

    private async rescheduleIdleEvent(
        deadline: RoomEventDeadline,
        context: AppInboxMessageContext<RoomEventDeadline>,
        { nowEpochMs, dueAt, closesAt }: {
            readonly nowEpochMs: number;
            readonly dueAt: number;
            readonly closesAt: number;
        }
    ) {
        const signals = deadline.kind === 'idle' && dueAt < closesAt
            ? [
                roomEventSignal({ ...deadline, dueAtEpochMs: dueAt }, {
                    serviceId: this.config.serviceId,
                    traceId: context.message.id.traceId,
                    createdAtEpochMs: nowEpochMs
                })
            ]
            : [];
        return await this.dependencies.appInbox.commit(
            context,
            deadline,
            (tx) => writeAppOutboxInserts(tx, signals)
        );
    }
    private async settle(deadline: RoomEventDeadline, context: AppInboxMessageContext<RoomEventDeadline>) {
        const before = await this.repository.read(deadline.lobby);
        // Delivery established that the wake is due on its worker. A second writer's clock may trail that observation.
        const nowEpochMs = Math.max(this.dependencies.nowEpochMs(), deadline.dueAtEpochMs);
        if (!before || before.value.closed) {
            return await this.dependencies.appInbox.commit(context, deadline, async () => {});
        }
        const event = before.value;
        let command: RoomEvent.Command = { action: 'settle' };
        const fences: RuntimeStateGuardedBatchEffect[] = [];
        if ((deadline.kind === 'idle' || deadline.kind === 'departure') && nowEpochMs < event.closesAt) {
            const lifetime = await readRoomEventLifetime(this.dependencies.groups, event);
            if (nowEpochMs < lifetime.dueAt) {
                return this.rescheduleIdleEvent(deadline, context, {
                    nowEpochMs,
                    dueAt: lifetime.dueAt,
                    closesAt: event.closesAt
                });
            }
            fences.push(...idleEventFences(lifetime, nowEpochMs));
            command = { action: 'close' };
        }
        const observation = deadline.kind === 'organizer' ? await this.authority.recovery(event, nowEpochMs) : null;
        const current = observeRecovery(event, observation);
        let after = changeRoomEvent({ event: current, command, principalId: event.organizerId, nowEpochMs });
        if (
            current !== event && current === after &&
            !jsonEquals(current.organizerRecovery?.loss ?? null, event.organizerRecovery?.loss ?? null)
        ) {
            after = { ...current, revision: event.revision + 1 };
        }
        if (observation) {
            fences.push(...observation.fences);
        }
        if (after === before.value) {
            return await this.dependencies.appInbox.commit(context, deadline, async () => {});
        }
        const audience = (await this.dependencies.groups.listMembers(deadline.lobby)).filter((member) =>
            member.status === 'active'
        )
            .map((member) => member.principalId);
        return await this.commit(
            {
                before,
                after,
                actor: null,
                command,
                nowEpochMs,
                traceId: context.message.id.traceId,
                requestId: roomEventDeadlineRoute(deadline).resourceId,
                authority: { audience, fences }
            },
            context,
            deadline
        );
    }

    private async prepareAccess(transition: EventTransition) {
        const { before, after, authority, nowEpochMs, traceId } = transition;
        return await this.dependencies.roomAccess.prepare({
            before: before?.value ?? null,
            after,
            lobbyRef: after.lobby,
            guestCreation: transition.guestCreation,
            command: transition.command,
            actor: transition.actor,
            guestTransport: transition.guestTransport,
            actorGuestLease: authority.guestLease,
            requestId: transition.requestId,
            nowEpochMs,
            traceId
        });
    }

    private async commit<Result>(
        transition: EventTransition,
        context: AppInboxMessageContext<Result>,
        result: Result
    ): Promise<Result> {
        const { before, after, authority, nowEpochMs, traceId } = transition;
        decodeRoomEvent(after);
        const writes = await this.prepareAccess(transition);
        const publication = this.repository.prepare({
            before,
            after,
            fences: remainingAuthorityFences(authority.fences, writes),
            createdAtEpochMs: nowEpochMs,
            retentionMs: this.config.finishedRetentionMs,
            serviceId: this.config.serviceId,
            traceId,
            audience: authority.audience
        });
        const { match } = transition;
        const handoff = match
            ? prepareEventHandoff({
                match,
                writes,
                pool: match.pool,
                traceId,
                nowEpochMs,
                serviceId: this.config.serviceId,
                finishedRetentionMs: this.config.finishedRetentionMs
            })
            : null;
        const committed = await this.dependencies.appInbox.commit(context, result, {
            validBeforeEpochMs: handoff?.validBeforeEpochMs ?? transition.validBeforeEpochMs ?? null,
            timing: null,
            write: async (transaction) => {
                if (handoff) {
                    await writeMatchmakingSettlement(transaction, handoff.settlement);
                    await writeGuardedViewPublication(transaction, handoff.invitation);
                }
                await writeGuardedViewPublication(transaction, publication);
                await this.dependencies.roomAccess.write(transaction, writes);
            }
        });
        if (match && handoff) {
            recordMatchmakingOutcomes(
                this.dependencies.eventMatches?.timing,
                match.pool,
                handoff.settlement.transition
            );
        }
        return committed;
    }
}

export function decodeEventResult(value: unknown): TemporaryEventService.Result {
    const row = requireRecord(value, 'Event result');
    requireExactKeys(row, ['revision'], 'Event result');
    requirePositiveInteger(row.revision, 'Event revision');
    return { revision: Number(row.revision) };
}
