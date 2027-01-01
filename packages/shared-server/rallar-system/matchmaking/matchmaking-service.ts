import type { GroupRef } from '@shared/api/group-types.ts';
import type { EventMatchSnapshot } from '@shared/api/matchmaking/event-match.ts';
import type { MatchmakingPolicy } from '@shared/api/matchmaking/matchmaking-policy.ts';
import type { MatchmakingMutationResult } from '@shared/api/matchmaking/matchmaking-request.ts';
import { roomLobbyApplicationDefault } from '@shared/api/room-lobbies/room-lobby-policy.ts';
import { type RoomLobby } from '@shared/api/room-lobbies/room-lobby.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import {
    toAppInboxCommandAttempt,
    type AppInboxCommandAttempt,
    type AppInboxMessageContext
} from '../app-inbox/app-inbox-contracts.ts';
import type { AuthSessionPersistence } from '../auth/persistence/auth-session-persistence.ts';
import type { PersistedAuthSession } from '../auth/persistence/persisted-auth-session.ts';
import type { ClientStateRepository } from '../client-state/persistence/client-state-repository.ts';
import { validateComputedProjection } from '../computed-data-validation.ts';
import type { NewGroupCohortAdmissionInput } from '../group-state/mutation/membership/compute-new-group-cohort-admission.ts';
import type { GroupStateRepository } from '../group-state/persistence/group-state-repository.ts';
import { timeRallarAsync, type RallarTimingSink } from '../observability/timing.ts';
import type { PartyRepository } from '../parties/persistence/party-repository.ts';
import { computeSha256CanonicalJson } from '../protocol/compute-sha256-canonical-json.ts';
import { decodeJsonWireValue } from '../protocol/json-wire-identity.ts';
import type { EventInvitationService } from '../room-events/invitations/event-invitation-service.ts';
import {
    computeMatchmakingExpiry,
    computeMatchmakingMutation,
    validateMatchmakingMutation,
    writeMatchmakingMutation,
    writeMatchmakingSettlement
} from './compute-matchmaking-mutation.ts';
import {
    readEventMatchAuthority,
    readEventMatchView,
    type EventMatchAuthority
} from './event-match-authority.ts';
import { readMatchmakingAdmission } from './matchmaking-admission.ts';
import {
    decodeMatchmakingCommand,
    decodeMatchmakingResult,
    type MatchmakingCommand
} from './matchmaking-command.ts';
import { decodeMatchmakingDeadline, type MatchmakingDeadline } from './matchmaking-deadline.ts';
import { readMatchmakingPartyAuthority, type MatchmakingPartyAuthority } from './matchmaking-party-authority.ts';
import {
    activeMatchmakingSearches,
    type MatchmakingFinished,
    type MatchmakingPool,
    type MatchmakingProposal
} from './matchmaking-pool.ts';
import type { MatchmakingRepository } from './matchmaking-repository.ts';
import { recordMatchmakingOutcomes } from './record-matchmaking-outcomes.ts';

export namespace MatchmakingService {
    export interface Config {
        readonly partyOffersEnabled: boolean;
        readonly lobbyPoliciesByApplication?: Readonly<Record<string, RoomLobby.Policy>>;
        readonly serviceId: string;
        readonly finishedRetentionMs: number;
        readonly defaultPolicy: MatchmakingPolicy;
        readonly policiesByApplication: Readonly<Record<string, MatchmakingPolicy>>;
    }

    export interface Dependencies {
        readonly invitations?: Pick<EventInvitationService, 'readAvailableGathering'>;
        readonly appInbox: RallarServerAppInbox;
        readonly repository: MatchmakingRepository;
        readonly parties: PartyRepository;
        readonly clients: Pick<ClientStateRepository, 'readPrincipalSnapshot' | 'findSessionEntry'>;
        readonly authSessions: Pick<AuthSessionPersistence, 'findSessionBySessionIdEntry'>;
        readonly groups: GroupStateRepository;
        readonly nowEpochMs: () => number;
        readonly timing: RallarTimingSink | undefined;
    }

    export interface AdmissionRead {
        readonly command: MatchmakingCommand;
        readonly attempt: AppInboxCommandAttempt;
        readonly pool: MatchmakingRepository.Read;
        readonly nowEpochMs: number;
        readonly actor: RuntimeStateEntryValue<PersistedAuthSession> | undefined;
        readonly proposal: MatchmakingProposal | null;
        readonly partyAuthority: MatchmakingPartyAuthority;
    }

    export interface Read {
        readonly partyOffersEnabled: boolean;
        readonly command: MatchmakingCommand;
        readonly attempt: AppInboxCommandAttempt;
        readonly nowEpochMs: number;
        readonly pool: MatchmakingRepository.Read;
        readonly eventAuthority: EventMatchAuthority | null;
        readonly partyAuthority: MatchmakingPartyAuthority;
        readonly finished: MatchmakingFinished | null;
        /** Whether the session in which the account's current search began is gone. */
        readonly searchBeganInEndedSession: boolean;
        readonly sessions: readonly RuntimeStateEntryValue<PersistedAuthSession>[];
        readonly admission: NewGroupCohortAdmissionInput | null;
        readonly finishedRetentionMs: number;
    }
}

export class MatchmakingService {
    readonly expire: RallarServerAppInbox.Operation<MatchmakingDeadline, MatchmakingDeadline>;
    readonly mutate: RallarServerAppInbox.Operation<MatchmakingCommand, MatchmakingMutationResult>;
    private readonly dependencies: MatchmakingService.Dependencies;
    private readonly config: MatchmakingService.Config;

    constructor(dependencies: MatchmakingService.Dependencies, config: MatchmakingService.Config) {
        this.dependencies = dependencies;
        this.config = config;
        this.expire = this.registerExpiry();
        this.mutate = dependencies.appInbox.register({
            type: 'app:rallar-matchmaking:mutate',
            decodeEnvelope: ({ data }) => decodeMatchmakingCommand(data),
            encodeEnvelope: (command) => ({ data: decodeJsonWireValue(command, 'Matchmaking command') }),
            toBinding: (command) => ({
                contextId: computeSha256CanonicalJson({ scope: command.scope, principalId: command.principalId }),
                resourceId: command.requestId
            }),
            toLogicalCommand: (command) =>
                decodeJsonWireValue(
                    { ...command, capturedAtEpochMs: null, policy: null, serviceId: null },
                    'Logical matchmaking command'
                ),
            materialize: (command) => ({
                ...command,
                capturedAtEpochMs: dependencies.nowEpochMs(),
                serviceId: config.serviceId,
                policy: Object.hasOwn(config.policiesByApplication, command.scope.applicationId)
                    ? config.policiesByApplication[command.scope.applicationId]!
                    : config.defaultPolicy
            }),
            encodeResult: (result) => decodeJsonWireValue(result, 'Matchmaking result'),
            decodeResult: decodeMatchmakingResult,
            writeQueuedCommand: (command, context) => this.writeQueuedCommand(command, context)
        });
    }

    async readEventMatch(source: GroupRef, principalId: string, sessionId: string): Promise<EventMatchSnapshot | null> {
        const { invitations, repository, nowEpochMs } = this.dependencies;
        const { applicationId, workspaceId } = source;
        const formats = this.config.policiesByApplication[applicationId]?.eventFormats;
        if (!invitations || !formats) {
            return null;
        }
        const now = nowEpochMs();
        const { pool } = await repository.readCurrent({
            scope: { applicationId, workspaceId },
            principalId,
            nowEpochMs: now
        });
        return readEventMatchView({ invitations, pool, now, formats }, { source, principalId, sessionId });
    }

    private registerExpiry(): RallarServerAppInbox.Operation<MatchmakingDeadline, MatchmakingDeadline> {
        return this.dependencies.appInbox.register({
            type: 'app:rallar-matchmaking:expire',
            decodeEnvelope: ({ data }) => decodeMatchmakingDeadline(data),
            encodeEnvelope: (command) => ({ data: decodeJsonWireValue(command, 'Matchmaking deadline') }),
            toBinding: (command) => ({
                contextId: computeSha256CanonicalJson(command.scope),
                resourceId: command.deadlineId
            }),
            toLogicalCommand: (command) => decodeJsonWireValue(command, 'Matchmaking deadline'),
            materialize: (command) => command,
            encodeResult: (result) => decodeJsonWireValue(result, 'Matchmaking expiry result'),
            decodeResult: (value, command) => {
                const result = decodeMatchmakingDeadline(value);
                if (!jsonEquals(result, command)) {
                    throw new TypeError('Matchmaking expiry result differs from its command');
                }
                return result;
            },
            writeQueuedCommand: (command, context) => this.writeQueuedExpiry(command, context)
        });
    }

    private async writeQueuedExpiry(
        command: MatchmakingDeadline,
        context: AppInboxMessageContext<MatchmakingDeadline>
    ): Promise<MatchmakingDeadline> {
        const nowEpochMs = this.dependencies.nowEpochMs();
        if (nowEpochMs < command.dueAtEpochMs) {
            throw new Error('Matchmaking deadline is not due');
        }
        const read = {
            pool: await this.dependencies.repository.read(command.scope),
            policy: this.config.defaultPolicy,
            nowEpochMs,
            serviceId: this.config.serviceId,
            traceId: context.message.id.traceId,
            finishedRetentionMs: this.config.finishedRetentionMs
        };
        const computed = computeMatchmakingExpiry(read);
        const issue = validateComputedProjection(computeMatchmakingExpiry(read), computed, 'Matchmaking expiry')[0];
        if (issue !== undefined) {
            throw issue.cause;
        }
        const result = await this.dependencies.appInbox.commit(context, command, async (transaction) => {
            if (computed) {
                await writeMatchmakingSettlement(transaction, computed);
            }
        });
        if (computed) {
            recordMatchmakingOutcomes(this.dependencies.timing, read.pool, computed.transition);
        }
        return result;
    }

    private async writeQueuedCommand(
        command: MatchmakingCommand,
        context: AppInboxMessageContext<MatchmakingMutationResult>
    ): Promise<MatchmakingMutationResult> {
        const event = {
            component: 'matchmaking',
            principalId: command.principalId,
            requestId: command.requestId,
            traceId: context.message.id.traceId,
            details: { attempt: context.entry.dequeueAudit.attempts }
        };
        const timing = this.dependencies.timing;
        const read = await timeRallarAsync(
            timing,
            { ...event, operation: 'read' },
            () => this.read(command, toAppInboxCommandAttempt(context))
        );
        const computed = await timeRallarAsync(
            timing,
            { ...event, operation: 'compute' },
            async () => computeMatchmakingMutation(read)
        );
        const issues = await timeRallarAsync(
            timing,
            { ...event, operation: 'validate' },
            async () => validateMatchmakingMutation(read, computed)
        );
        if (issues[0] !== undefined) {
            throw issues[0].cause;
        }
        const result = await timeRallarAsync(
            timing,
            { ...event, operation: 'commit' },
            () =>
                this.dependencies.appInbox.commit(context, computed.result, {
                    validBeforeEpochMs: computed.validBeforeEpochMs,
                    timing: { sink: timing, event: { ...event, operation: 'write' } },
                    write: (transaction) => writeMatchmakingMutation(transaction, computed)
                })
        );
        recordMatchmakingOutcomes(timing, read.pool, computed.transition);
        return result;
    }

    private async read(command: MatchmakingCommand, attempt: AppInboxCommandAttempt): Promise<MatchmakingService.Read> {
        const nowEpochMs = Math.max(this.dependencies.nowEpochMs(), command.capturedAtEpochMs ?? 0);
        const requestedParty = command.request.action === 'start-party'
            ? await this.dependencies.parties.read({ ...command.scope, partyId: command.request.partyId })
            : null;
        const principals = [
            command.principalId,
            ...(requestedParty?.record?.members.map((member) => member.principalId) ?? [])
        ];
        const [pool, actor, finished] = await Promise.all([
            this.dependencies.repository.read(command.scope, principals),
            command.groupId ? undefined : this.dependencies.authSessions.findSessionBySessionIdEntry(command.sessionId),
            this.dependencies.repository.readFinished({
                scope: command.scope,
                principalId: command.principalId,
                searchId: command.request.searchId,
                nowEpochMs
            })
        ]);
        const { invitations } = this.dependencies;
        const eventAuthority = command.groupId && invitations
            ? await readEventMatchAuthority({
                invitations,
                pool: pool.pool,
                now: nowEpochMs,
                formats: this.config.policiesByApplication[command.scope.applicationId]?.eventFormats ?? []
            }, command)
            : null;
        const current = pool.pool.proposals.find((row) =>
            row.participants.some((player) =>
                player.principalId === command.principalId && player.searchId === command.request.searchId
            )
        );
        const proposal = pendingAdmission(current, command, nowEpochMs);
        const partyAuthority = await readMatchmakingPartyAuthority({
            command,
            pool,
            requestedParty,
            parties: this.dependencies.parties,
            clients: this.dependencies.clients,
            current,
            finalConfirmation: proposal !== null
        });
        const observed = { command, attempt, pool, nowEpochMs, partyAuthority };
        const { admission, sessions } = await this.readAdmission({ ...observed, actor, proposal });
        return {
            ...observed,
            partyOffersEnabled: this.config.partyOffersEnabled,
            eventAuthority,
            finished,
            searchBeganInEndedSession: await this.readSearchBeganInEndedSession(command, pool.pool),
            sessions,
            admission,
            finishedRetentionMs: this.config.finishedRetentionMs
        };
    }

    private async readSearchBeganInEndedSession(command: MatchmakingCommand, pool: MatchmakingPool): Promise<boolean> {
        const search = activeMatchmakingSearches(pool).find(({ principalId }) => principalId === command.principalId);
        return command.request.action === 'cancel' && search !== undefined && search.sessionId !== command.sessionId &&
            await this.dependencies.authSessions.findSessionBySessionIdEntry(search.sessionId) === undefined;
    }

    private async readAdmission(
        input: MatchmakingService.AdmissionRead
    ): Promise<Pick<MatchmakingService.Read, 'admission' | 'sessions'>> {
        const { command, pool, nowEpochMs, attempt, actor, partyAuthority, proposal } = input;
        const admission = proposal === null ? null : await readMatchmakingAdmission({
            lobbyDefault: roomLobbyApplicationDefault(
                this.config.lobbyPoliciesByApplication,
                command.scope.applicationId
            ),
            groups: this.dependencies.groups,
            proposal,
            partySearches: pool.partySearches,
            command,
            nowEpochMs,
            ...attempt,
            finishedRetentionMs: this.config.finishedRetentionMs
        });
        const sessionIds = new Set([
            ...partyAuthority.presence.flatMap((member) => member.sessions.map(({ value }) => value.sessionId)),
            ...proposal?.participants.map((member) => member.sessionId) ?? []
        ]);
        sessionIds.delete(command.sessionId);
        const entries = await Promise.all(
            [...sessionIds].map((id) => this.dependencies.authSessions.findSessionBySessionIdEntry(id))
        );
        const sessions = [actor, ...entries].filter((entry) => entry !== undefined);
        return { admission, sessions };
    }
}

function pendingAdmission(
    proposal: MatchmakingProposal | undefined,
    command: MatchmakingCommand,
    nowEpochMs: number
): MatchmakingProposal | null {
    if (
        command.request.action !== 'confirm' || !proposal || proposal.expiresAtEpochMs <= nowEpochMs ||
        proposal.participants.some((player) =>
            player.principalId !== command.principalId && player.confirmedAtEpochMs === null
        )
    ) {
        return null;
    }
    return {
        ...proposal,
        participants: proposal.participants.map((player) =>
            player.principalId !== command.principalId ? player : {
                ...player,
                sessionId: command.sessionId,
                sessionIssuedAtEpochMs: command.sessionIssuedAtEpochMs,
                sessionExpiresAtEpochMs: command.sessionExpiresAtEpochMs
            }
        )
    };
}
