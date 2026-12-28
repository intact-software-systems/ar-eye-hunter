import { decodeEventInvitationResult, type EventInvitationResult } from '@shared/api/room-events/event-invitation.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { RallarServerAppInbox } from '../../../rallar-server/rallar-server-app-inbox.ts';
import type { RuntimeStateRepositoryLike } from '../../../runtime-state/runtime-state-repository.ts';
import type { AppInboxMessageContext } from '../../app-inbox/app-inbox-contracts.ts';
import type { AppInboxFailure } from '../../app-inbox/app-inbox-failure.ts';
import { validateComputedProjection } from '../../computed-data-validation.ts';
import { writeFriendsMutation } from '../../friends/write-friends-mutation.ts';
import { readGuestAdmissionChange } from '../../group-state/mutation/membership/guest-admission-change.ts';
import { writeGroupMutation } from '../../group-state/mutation/write/write-group-mutation.ts';
import { writeMatchmakingSettlement } from '../../matchmaking/compute-matchmaking-mutation.ts';
import type { MatchmakingRepository } from '../../matchmaking/matchmaking-repository.ts';
import { recordMatchmakingOutcome, recordMatchmakingOutcomes } from '../../matchmaking/record-matchmaking-outcomes.ts';
import { timeRallarAsync, type RallarTimingSink } from '../../observability/timing.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { decodeJsonWireValue } from '../../protocol/json-wire-identity.ts';
import { writeGuardedViewPublication } from '../../websocket/outbox/guarded-view-publication.ts';
import { readAccountDelivery, type AccountDelivery } from './account-delivery.ts';
import { readAccountEventAdmission, type AccountEventAdmission } from './account-event-admission.ts';
import type { AccountParty } from './account-party.ts';
import {
    computeEventInvitation,
    decideInvitation,
    type InvitationAttempt,
    type InvitationOutcome
} from './compute-event-invitation.ts';
import { readInvitationSlot } from './event-invitation-store.ts';
import type { InvitationAuthorityDependencies } from './invitation-authority.ts';
import {
    decodeInvitationCommand,
    type InvitationActor,
    type InvitationCommand,
    type InvitationSubmission
} from './invitation-command.ts';
import { invitationStamp, invitationView } from './invitation-view.ts';
import {
    readAvailableGathering,
    readInvitation,
    type GatheringManager,
    type InvitationRead
} from './read-event-invitation.ts';

export namespace EventInvitationService {
    export interface Dependencies
        extends
            InvitationAuthorityDependencies,
            AccountDelivery.Dependencies,
            AccountEventAdmission.Dependencies,
            AccountParty.Dependencies {
        readonly appInbox: RallarServerAppInbox;
        readonly matchmaking: Pick<MatchmakingRepository, 'read'>;
        readonly runtime: Pick<RuntimeStateRepositoryLike, 'findEntry'>;
        readonly scopes: readonly StateScope[];
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
        readonly friendLifetimeMs: number;
        readonly nowEpochMs: () => number;
        readonly timing: RallarTimingSink | undefined;
    }
}

export class EventInvitationService {
    private readonly dependencies: EventInvitationService.Dependencies;
    private readonly operation: RallarServerAppInbox.Operation<InvitationCommand, EventInvitationResult>;
    constructor(dependencies: EventInvitationService.Dependencies) {
        this.dependencies = dependencies;
        this.operation = dependencies.appInbox.register({
            type: 'app:rallar-event:invitation',
            decodeEnvelope: ({ data }) => decodeInvitationCommand(data),
            encodeEnvelope: (command) => ({ data: decodeJsonWireValue(command, 'Invitation') }),
            toBinding: ({ source, principalId, requestId }) => ({
                contextId: computeSha256CanonicalJson({ source, principalId }),
                resourceId: requestId
            }),
            toLogicalCommand: (command) =>
                decodeJsonWireValue({ ...command, capturedAtEpochMs: 0, authority: null }, 'Invitation intent'),
            materialize: (command) => command,
            encodeResult: (result) => ({ ...result }),
            decodeResult: (value, command) => {
                const result = decodeEventInvitationResult(value);
                if (result.invitationId !== command.request.invitationId) {
                    throw new TypeError('Another invitation receipt.');
                }
                return result;
            },
            writeQueuedCommand: (command, context) => this.writeQueuedInvitation(command, context)
        });
    }

    async readAvailableGathering(actor: GatheringManager, now: number) {
        return readAvailableGathering(this.dependencies, actor, now);
    }

    async view(actor: InvitationActor) {
        const { runtime, nowEpochMs } = this.dependencies;
        const { invitationId } = await readInvitationSlot(runtime, actor.source);
        if (!invitationId) {
            return null;
        }
        const read = await readInvitation(this.dependencies, { actor, invitationId, now: nowEpochMs(), command: null });
        return read ? invitationView(read) : null;
    }

    async submit(
        input: InvitationSubmission,
        traceId: string
    ): Promise<Either<AppInboxFailure, EventInvitationResult>> {
        const intent = { ...input, capturedAtEpochMs: 0, authority: 'uncaptured' };
        const retained = await this.operation.readReplay(intent);
        if (retained) {
            return retained;
        }
        const now = this.dependencies.nowEpochMs();
        const command = { ...intent, capturedAtEpochMs: now };
        const { invitationId } = command.request;
        const read = await readInvitation(this.dependencies, { actor: input, invitationId, now, command });
        if (!read || !decideInvitation(read, command)) {
            return Either.ofRight({ status: 'unavailable', invitationId });
        }
        return this.operation.submit({ command: { ...command, authority: invitationStamp(read) }, traceId });
    }

    private async read(command: InvitationCommand, traceId: string): Promise<InvitationAttempt> {
        const { nowEpochMs, serviceId, finishedRetentionMs: retentionMs } = this.dependencies;
        const { request, principalId, sessionId, capturedAtEpochMs } = command;
        const { invitationId } = request;
        const now = nowEpochMs();
        const read = await readInvitation(this.dependencies, { actor: command, invitationId, now, command });
        const attempt = {
            read,
            command,
            traceId,
            serviceId,
            retentionMs,
            delivery: null,
            account: null,
            guest: null,
            matchmaking: null
        };
        if (!read || !decideInvitation(read, command) || invitationStamp(read) !== command.authority) {
            return attempt;
        }
        if (request.action === 'open' || request.action === 'offer') {
            const { applicationId, workspaceId } = command.source;
            return {
                ...attempt,
                matchmaking: await this.dependencies.matchmaking.read({ applicationId, workspaceId })
            };
        }
        if (request.action === 'invite') {
            const delivery = await readAccountDelivery(this.dependencies, {
                invitationId,
                traceId,
                nowEpochMs: now,
                principalId,
                sessionId,
                capturedAtEpochMs,
                recipientId: request.recipientId,
                lobby: request.lobby
            });
            return { ...attempt, delivery };
        }
        return request.action === 'claim' ? this.readClaim({ ...attempt, read }, request) : attempt;
    }

    private async readClaim(
        attempt: InvitationAttempt & { readonly read: InvitationRead; },
        request: Extract<InvitationCommand['request'], { action: 'claim'; }>
    ): Promise<InvitationAttempt> {
        const { command, read, traceId, serviceId, retentionMs } = attempt;
        const { principalId, sessionId } = command;
        const { invitationId } = request;
        const { now } = read;
        const requestId = 'event-' +
            computeSha256CanonicalJson({ invitationId, principalId, requestId: command.requestId });
        const facts = { requestId, traceId, nowEpochMs: now };
        const roomRef = request.lobby;
        if (!request.guest) {
            const account = await readAccountEventAdmission(this.dependencies, {
                ...facts,
                roomRef,
                principalId,
                sessionId
            });
            return { ...attempt, account };
        }
        const guest = await readGuestAdmissionChange(this.dependencies.groups, {
            ...facts,
            roomRef,
            principalId: request.guest.principalId,
            displayName: request.guest.displayName,
            guestTransport: { sessionId: request.guest.sessionId, accessTokenDigest: request.guest.accessTokenDigest },
            action: 'invite',
            actor: null,
            expiresAtEpochMs: read.record.expiresAtEpochMs,
            serviceId,
            finishedRetentionMs: retentionMs
        });
        return { ...attempt, guest };
    }

    private async writeQueuedInvitation(
        command: InvitationCommand,
        context: AppInboxMessageContext<EventInvitationResult>
    ) {
        const { timing, appInbox } = this.dependencies;
        const event = {
            component: 'event-invitation',
            requestId: command.requestId,
            traceId: context.message.id.traceId
        };
        const attempt = await timeRallarAsync(
            timing,
            { ...event, operation: 'read' },
            () => this.read(command, event.traceId)
        );
        const computed = await timeRallarAsync(
            timing,
            { ...event, operation: 'compute' },
            async () => computeEventInvitation(attempt)
        );
        const issues = await timeRallarAsync(
            timing,
            { ...event, operation: 'validate' },
            async () => validateComputedProjection(computeEventInvitation(attempt), computed, 'Event invitation')
        );
        if (issues[0]) {
            throw issues[0].cause;
        }
        const { result, admission, delivery, publication, validBeforeEpochMs } = computed;
        const committed = await timeRallarAsync(
            timing,
            { ...event, operation: 'commit' },
            () =>
                appInbox.commit(context, result, {
                    validBeforeEpochMs,
                    timing: { sink: timing, event: { ...event, operation: 'write' } },
                    write: async (transaction) => {
                        if (computed.matchmaking) {
                            await writeMatchmakingSettlement(transaction, computed.matchmaking);
                        }
                        if (delivery) {
                            await writeFriendsMutation(transaction, delivery);
                        }
                        if (admission) {
                            await writeGroupMutation(transaction, admission);
                        }
                        await writeGuardedViewPublication(transaction, publication);
                    }
                })
        );
        recordInvitationOutcomes(timing, attempt, computed);
        return committed;
    }
}

function recordInvitationOutcomes(
    timing: RallarTimingSink | undefined,
    attempt: InvitationAttempt,
    { matchmaking, result }: InvitationOutcome
) {
    if (matchmaking && attempt.matchmaking) {
        recordMatchmakingOutcomes(timing, attempt.matchmaking, matchmaking.transition);
    }
    const invitation = attempt.read;
    if (result.status === 'accepted' && invitation?.event.stored.opposingInvitationId === result.invitationId) {
        recordMatchmakingOutcome(timing, {
            operation: 'started',
            format: 'event',
            durationMs: invitation.now - invitation.event.stored.createdAt
        });
    }
}
