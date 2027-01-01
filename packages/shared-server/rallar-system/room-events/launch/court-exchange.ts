import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { resolveCourtDestination } from '@shared/api/room-guests/court-destination-policy.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import type { GuestEventPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { RoomOwnedAppData } from '../../../app-data/room-owned-app-data.ts';
import type { RallarServerAppInbox } from '../../../rallar-server/rallar-server-app-inbox.ts';
import type { AppInboxMessageContext } from '../../app-inbox/app-inbox-contracts.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { decodeJsonWireValue } from '../../protocol/json-wire-identity.ts';
import type { RoomEventAuthority } from '../room-event-authority.ts';
import type { RoomEventRepository } from '../room-event-repository.ts';
import type { EventTransition, TemporaryEventService } from '../temporary-event-service.ts';
import { collectReceipt } from './collect-receipt.ts';
import { decodeCourtCommand, type CourtCommand } from './command.ts';
import { destinationFor, issueLaunch, readGrant, redeemLaunch } from './exchange.ts';

export interface CourtDeployments {
    readonly policies: Readonly<Record<string, GuestEventPolicy>>;
    readonly data: Pick<RoomOwnedAppData, 'read'>;
}

interface CourtExchangeDependencies extends CourtDeployments {
    readonly repository: RoomEventRepository;
    readonly authority: RoomEventAuthority;
    readonly appInbox: RallarServerAppInbox;
    readonly nowEpochMs: () => number;
    readonly commit: (
        transition: EventTransition,
        context: AppInboxMessageContext<TemporaryEventService.Result>,
        result: TemporaryEventService.Result
    ) => Promise<TemporaryEventService.Result>;
    readonly decodeResult: typeof import('../temporary-event-service.ts').decodeEventResult;
}

interface CourtTransitionBase extends Pick<EventTransition, 'nowEpochMs' | 'traceId' | 'requestId' | 'command'> {
    readonly before: NonNullable<EventTransition['before']>;
}

export class CourtExchange {
    readonly operation: RallarServerAppInbox.Operation<CourtCommand, TemporaryEventService.Result>;
    private readonly dependencies: CourtExchangeDependencies;

    constructor(dependencies: CourtExchangeDependencies) {
        this.dependencies = dependencies;
        this.operation = dependencies.appInbox.register({
            type: 'app:rallar-events:court-exchange',
            decodeEnvelope: ({ data }) => decodeCourtCommand(data),
            encodeEnvelope: (command) => ({ data: decodeJsonWireValue(command) }),
            toBinding: (command) => ({
                contextId: computeSha256CanonicalJson(command.lobby),
                resourceId: command.requestId
            }),
            toLogicalCommand: (command) => decodeJsonWireValue(command),
            materialize: (command) => command,
            encodeResult: (result) => ({ revision: result.revision }),
            decodeResult: dependencies.decodeResult,
            writeQueuedCommand: (command, context) => this.write(command, context)
        });
    }

    private policy(event: RoomEvent, groupId: string) {
        const { lobby } = event;
        const policy = this.dependencies.policies[lobby.applicationId];
        const court = event.courts.find((c) => c.groupId === groupId);
        const deployment = court && policy?.courtDestinations &&
            resolveCourtDestination(policy.courtDestinations, court);
        if (!deployment || policy.workspaceId !== lobby.workspaceId) {
            throw new TypeError('Court deployment unavailable.');
        }
        return deployment;
    }

    private async collect(
        event: RoomEvent,
        command: Extract<CourtCommand, { action: 'collect'; }>
    ): Promise<RoomEvent> {
        const { groupId, occurrence, principalId, origin } = command;
        const policy = this.policy(event, groupId);
        const launch = event.destinations?.find((l) =>
            l.destination.courtId === groupId && l.destination.occurrence === occurrence
        );
        if (
            !launch || origin !== new URL(policy.returnUrl).origin ||
            !jsonEquals(launch.destination, destinationFor(event, policy, command)) ||
            (principalId !== event.organizerId &&
                !launch.grants.some((g) => g.principalId === principalId && g.sessionId))
        ) {
            throw new TypeError('This match is not available for collection.');
        }
        const receipt = await collectReceipt(this.dependencies.data, launch, policy);
        const receipts = event.receipts ?? [];
        const previous = receipts.find((r) => r.destination.matchId === launch.destination.matchId);
        if (previous) {
            if (!jsonEquals(previous, receipt)) {
                throw new TypeError('A different result has already been accepted.');
            }
            return event;
        }
        return { ...event, revision: event.revision + 1, receipts: [...receipts, receipt] };
    }

    async current(lobby: GroupRef, digest: string) {
        const event = (await this.dependencies.repository.read(lobby))?.value;
        if (!event || event.closed || event.closesAt <= this.dependencies.nowEpochMs()) {
            throw new TypeError('Event unavailable.');
        }
        const { launch, grant } = readGrant(event, digest);
        return { destination: launch.destination, grant, policy: this.policy(event, launch.destination.courtId) };
    }

    private async write(command: CourtCommand, context: AppInboxMessageContext<TemporaryEventService.Result>) {
        const { repository, authority, nowEpochMs, commit, appInbox } = this.dependencies;
        const { requestId, lobby } = command;
        const before = await repository.read(lobby);
        const now = nowEpochMs();
        if (!before || before.value.closed || before.value.closesAt <= now) {
            throw new TypeError('Event unavailable.');
        }
        const event = before.value;
        const base = {
            before,
            nowEpochMs: now,
            traceId: context.message.id.traceId,
            requestId,
            command: { action: 'settle' } as const
        };
        if (command.action === 'redeem') {
            return this.redeem(command, context, base);
        }
        const verified = await authority.read(command, event, now);
        const after = command.action === 'issue'
            ? issueLaunch({ event, policy: this.policy(event, command.offer.groupId), input: command, now })
            : await this.collect(event, command);
        if (after === event) {
            return await appInbox.commit(context, { revision: event.revision }, async () => {});
        }
        return await commit(
            { ...base, after, actor: command, authority: verified, validBeforeEpochMs: event.closesAt },
            context,
            { revision: after.revision }
        );
    }

    private async redeem(
        command: Extract<CourtCommand, { action: 'redeem'; }>,
        context: AppInboxMessageContext<TemporaryEventService.Result>,
        base: CourtTransitionBase
    ) {
        const { authority, appInbox, commit } = this.dependencies;
        const { lobby } = command;
        const { before: { value: event }, nowEpochMs: now } = base;
        const { launch, grant } = readGrant(event, command.digest);
        const policy = this.policy(event, launch.destination.courtId);
        const after = redeemLaunch({ event, policy, input: command, now });
        const verified = await authority.read(
            { lobby, principalId: grant.principalId, sessionId: grant.issuerSessionId },
            event,
            now
        );
        const result = { revision: after.revision };
        if (event === after) {
            return await appInbox.commit(context, result, async () => {});
        }
        return await commit(
            {
                ...base,
                after,
                actor: { principalId: grant.clientId, sessionId: command.sessionId },
                authority: {
                    ...verified,
                    guestLease: verified.guestLease ??
                        { admittedAtEpochMs: now, expiresAtEpochMs: now + ROOM_GUEST_LIFETIME_MS }
                },
                guestTransport: { sessionId: command.sessionId, accessTokenDigest: command.accessTokenDigest },
                validBeforeEpochMs: Math.min(
                    grant.expiresAtEpochMs,
                    verified.guestLease?.expiresAtEpochMs ?? event.closesAt
                )
            },
            context,
            result
        );
    }
}
