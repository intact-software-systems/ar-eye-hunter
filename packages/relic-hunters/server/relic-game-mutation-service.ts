import {
    computeRoomOwnedAppDataSave,
    writeRoomOwnedAppData,
    type RoomOwnedAppData
} from '@shared-server/app-data/room-owned-app-data.ts';
import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { AppInboxCommandAttempt } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import {
    writeAppOutboxInserts,
    type AppOutboxInsert
} from '@shared-server/rallar-system/app-outbox/app-outbox-insert.ts';
import type { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import {
    AUTH_SESSIONS_BY_SESSION_NAMESPACE,
    authSessionKey
} from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import type { PersistedAuthSession } from '@shared-server/rallar-system/auth/persistence/persisted-auth-session.ts';
import {
    validateComputedProjection,
    type ComputedDataValidationIssue
} from '@shared-server/rallar-system/computed-data-validation.ts';
import {
    computeObservedGroupAuthority,
    writeObservedGroupAuthority,
    type ObservedGroupAuthority
} from '@shared-server/rallar-system/group-state/persistence/aggregate/observed-group-authority.ts';
import type { GroupStateAuthoritativeSnapshot } from '@shared-server/rallar-system/group-state/persistence/group-state-persistence-contracts.ts';
import type { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { SESSIONS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { groupStatePresenceSessionStorageKey } from '@shared-server/rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { canUpdateGroupSnapshot } from '@shared-server/rallar-system/group-state/policy/group-governance-policy.ts';
import { canSendGroupMessage } from '@shared-server/rallar-system/group-state/policy/group-message-policy.ts';
import { canReadGroupSnapshot } from '@shared-server/rallar-system/group-state/policy/group-snapshot-visibility-policy.ts';
import { decodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { writeTournamentGame } from '@shared-server/rallar-system/tournaments/tournament-result-repository.ts';
import type { TournamentResultRepository } from '@shared-server/rallar-system/tournaments/tournament-result-repository.ts';
import type { RuntimeStateEntryRead } from '@shared-server/runtime-state/runtime-state-json-store.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireOneOf,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import { groupSessionStartRefusal } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupPresenceSession, GroupSnapshot } from '@shared/api/group-types.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import type { RallarGameParticipant } from '@shared/rallar-game/rematch.ts';
import { Either } from '@shared/resilience/Either.ts';
import {
    applyRelicCommand,
    toPublicRelicSnapshot,
    toRelicRoomGroupRef,
    type RelicCommand,
    type RelicGameState,
    type RelicPublicSnapshot,
    type RelicRuleRefusal
} from '../mod.ts';
import { evaluateRelicRematchStart } from '../src/relic-rematch.ts';
import {
    advanceRelicTournamentClock,
    startRelicTournament,
    type RelicTournamentClock
} from '../src/tournament-expedition.ts';
import { computeRelicTournamentCancellation } from './compute-relic-tournament-cancellation.ts';
import { decodeRelicGameStateAppData } from './decode-relic-game-state-app-data.ts';
import { encodeRelicGameStateAppData } from './encode-relic-game-state-app-data.ts';
import {
    captureRelicGameMove,
    decodeRelicGameMove,
    toRelicCommand,
    type RelicGameMove
} from './relic-game-move.ts';
import { computeRelicHunterName, relicGuestMutationRefusal } from './relic-guest-participation.ts';
import { computeRelicTournamentDeadline } from './relic-tournament-deadline.ts';
import {
    computeRelicTournamentChange,
    relicMutationPlayerId,
    relicTournamentMutationRefusal,
    toRelicTournamentParticipation
} from './relic-tournament.ts';

import { computeRelicGamePublications } from './compute-relic-game-publications.ts';

const relicScope = toRelicRoomGroupRef('scope');
export const RELIC_ROOM_DATA_BINDING: RoomOwnedAppData.Binding = {
    applicationId: relicScope.applicationId,
    workspaceId: relicScope.workspaceId,
    namespace: 'relic-hunter-v1',
    storeName: 'relic-hunter-games'
};

export namespace RelicGameMutationService {
    export interface Actor {
        readonly clientId: string;
        readonly sessionId: string;
        readonly issuedAtEpochMs: number;
    }

    /** The transport's command: its trace rides the admitted envelope, never the captured command. */
    export interface CommandInput {
        readonly operation: 'ensure' | 'reset' | 'command';
        readonly gameId: string;
        readonly requestId: string;
        readonly traceId: string;
        readonly actor: Actor;
        readonly authorization: 'authenticated' | 'group-policy';
        readonly move: RelicCommand | null;
    }

    export interface PlayerCommand extends Omit<CommandInput, 'move' | 'traceId'> {
        readonly move: RelicGameMove | null;
    }

    export interface ClockCommand {
        readonly operation: 'tournament-clock';
        readonly gameId: string;
        readonly requestId: string;
        readonly actor: null;
        readonly authorization: 'tournament';
        readonly move: null;
        readonly clock: RelicTournamentClock;
    }

    export type Command = PlayerCommand | ClockCommand;

    export interface Ingress {
        readonly command: Command;
        readonly initial: RelicGameState | null;
        readonly capturedAtEpochMs: number;
        readonly serverPeerId: string;
    }

    export interface SessionObservation {
        readonly sessionId: string;
        readonly presence: RuntimeStateEntryRead<GroupPresenceSession>;
        readonly authentication: RuntimeStateEntryRead<PersistedAuthSession>;
    }

    export interface Read {
        readonly ingress: Ingress;
        readonly attemptAtEpochMs: number;
        readonly session: PersistedAuthSession | null;
        readonly group: GroupStateAuthoritativeSnapshot | null;
        readonly save: RoomOwnedAppData.Read;
        readonly tournament: TournamentResultRepository.Read | null;
        readonly sessionObservations: readonly SessionObservation[];
    }

    export interface Attempt extends Read, AppInboxCommandAttempt {}

    export interface RefusalReason {
        readonly code: string;
        readonly message: string;
        readonly httpStatus: 401 | 403 | 404 | 409;
    }

    export interface Refusal extends RefusalReason {
        readonly status: 'refused';
        readonly gameId: string;
    }

    export interface Initialized {
        readonly status: 'initialized';
        readonly gameId: string;
    }

    export interface Applied {
        readonly status: 'applied';
        readonly gameId: string;
    }

    export type Result = Initialized | Applied | Refusal;

    export interface Computed {
        readonly result: Result;
        readonly guard: ObservedGroupAuthority | null;
        readonly save: RoomOwnedAppData.Write | null;
        readonly tournamentWrite: TournamentResultRepository.Write | null;
        readonly outboxWrites: readonly AppOutboxInsert[];
    }

    export interface Dependencies {
        readonly groups: Pick<GroupStateRepository, 'readSnapshotWithAuthorityGuard' | 'readPresenceEntry'>;
        readonly sessions: Pick<AuthSessionPersistence, 'readSessionBySessionIdEntry'>;
        readonly data: Pick<RoomOwnedAppData, 'read'>;
        readonly tournaments: Pick<TournamentResultRepository, 'readRoom'>;
    }

    export interface ComputeInput {
        readonly read: Attempt;
        readonly previous: RelicGameState | null;
        readonly guard: ObservedGroupAuthority;
        readonly admissionNamespace: string;
    }

    export interface Config {
        readonly now: () => number;
        readonly wsOutboundAdmissionNamespace: string;
    }
}

/** One authoritative expedition mutation attempt. AppInbox owns completion, transaction and retry. */
export class RelicGameMutationService {
    private readonly dependencies: RelicGameMutationService.Dependencies;
    private readonly config: RelicGameMutationService.Config;

    constructor(dependencies: RelicGameMutationService.Dependencies, config: RelicGameMutationService.Config) {
        this.dependencies = dependencies;
        this.config = config;
    }

    capture(
        command: RelicGameMutationService.Command,
        initial: RelicGameState | null,
        serverPeerId: string
    ): RelicGameMutationService.Ingress {
        return decodeRelicGameIngress({
            command,
            initial: initial === null ? null : encodeRelicGameStateAppData(initial),
            serverPeerId,
            capturedAtEpochMs: this.config.now()
        });
    }

    async read(value: RelicGameMutationService.Ingress): Promise<RelicGameMutationService.Read> {
        const ingress = decodeRelicGameIngress({
            ...value,
            initial: value.initial === null ? null : encodeRelicGameStateAppData(value.initial)
        });
        const ref = toRelicRoomGroupRef(ingress.command.gameId);
        const [group, saves, tournament] = await Promise.all([
            this.dependencies.groups.readSnapshotWithAuthorityGuard(ref),
            this.dependencies.data.read(ref),
            this.dependencies.tournaments.readRoom(ref)
        ]);
        const save = saves.find(({ key }) =>
            key.namespace === RELIC_ROOM_DATA_BINDING.namespace &&
            key.storeName === RELIC_ROOM_DATA_BINDING.storeName && key.key === ref.groupId
        );
        if (save === undefined) {
            throw new TypeError('Relic room-owned AppData binding is missing');
        }
        const previous = save.entry === null
            ? null
            : decodeStoredRelicSave(save.entry.value, save.entry.schemaVersion, ingress.command.gameId);
        const observedSessionIds = ingress.command.actor === null ? [] : [
            ...new Set([
                ingress.command.actor.sessionId,
                ...(tournament === null
                    ? relicMutationPresenceSessionIds(ingress.command, previous)
                    : group?.snapshot.activeSessions.map((session) => session.sessionId) ?? [])
            ])
        ].sort();
        const sessionObservations = await Promise.all(observedSessionIds.map(async (sessionId) => {
            const [presence, authentication] = await Promise.all([
                this.dependencies.groups.readPresenceEntry({ ...ref, sessionId }),
                this.dependencies.sessions.readSessionBySessionIdEntry(sessionId)
            ]);
            return { sessionId, presence, authentication };
        }));
        return {
            ingress,
            group: group ?? null,
            session:
                sessionObservations.find((observation) => observation.sessionId === ingress.command.actor?.sessionId)
                    ?.authentication.value?.value ?? null,
            save,
            tournament,
            sessionObservations,
            attemptAtEpochMs: Math.max(this.config.now(), ingress.capturedAtEpochMs)
        };
    }

    needsInitialState(read: RelicGameMutationService.Read): boolean {
        if (read.tournament !== null || read.ingress.command.operation === 'tournament-clock') {
            return false;
        }
        if (
            authorizeRelicGameMutation(read) !== null || scheduledRelicStartRefusal(read) !== null
        ) {
            return false;
        }
        const { command } = read.ingress;
        const previous = read.save.entry === null
            ? null
            : decodeStoredRelicSave(read.save.entry.value, read.save.entry.schemaVersion, command.gameId);
        if (command.move?.kind === 'start-rematch') {
            const participants = presentRelicParticipants(read);
            return previous !== null && evaluateRelicRematchStart(previous, command.move, {
                        senderId: command.actor!.sessionId,
                        now: read.attemptAtEpochMs,
                        rematchParticipants: participants
                    }).right !== undefined;
        }
        return command.move?.kind !== 'leave-expedition' && command.move?.kind !== 'take-keeper' &&
            command.move?.kind !== 'set-rematch-ready' && command.move?.kind !== 'set-rematch-round-limit' &&
            (command.operation === 'reset' && previous?.phase !== 'finished' || read.save.entry === null);
    }

    async readCurrentSnapshot(
        command: RelicGameMutationService.CommandInput,
        serverPeerId: string
    ): Promise<RelicPublicSnapshot | null> {
        const read = await this.read(this.capture(captureRelicGameCommand(command), null, serverPeerId));
        const denial = authorizeRelicGameMutation(read, true);
        if (denial !== null) {
            throw new RelicGameMutationRefusedError(denial);
        }
        const entry = read.save.entry;
        return entry === null
            ? null
            : toPublicRelicSnapshot(
                decodeStoredRelicSave(entry.value, entry.schemaVersion, command.gameId),
                toRelicTournamentParticipation(read.tournament)
            );
    }

    async canRequestPlanning(sessionId: string, gameId: string, serverPeerId: string): Promise<boolean> {
        const session = (await this.dependencies.sessions.readSessionBySessionIdEntry(sessionId)).value?.value;
        if (!session) {
            return false;
        }
        const command: RelicGameMutationService.CommandInput = {
            operation: 'ensure',
            gameId,
            requestId: 'planning-authorization',
            traceId: 'planning-authorization',
            actor: { clientId: session.clientId, sessionId, issuedAtEpochMs: session.issuedAtEpochMs },
            authorization: 'group-policy',
            move: null
        };
        const read = await this.read(this.capture(captureRelicGameCommand(command), null, serverPeerId));
        if (authorizeRelicGameMutation(read) !== null || read.save.entry === null) {
            return false;
        }
        if (
            !read.group || !canSendGroupMessage({
                snapshot: read.group.snapshot,
                actor: { principalId: session.clientId, sessionId },
                senderSessionId: sessionId,
                nowEpochMs: read.attemptAtEpochMs
            }).allowed
        ) {
            return false;
        }
        const state = decodeStoredRelicSave(read.save.entry.value, read.save.entry.schemaVersion, gameId);
        return state.players.some((player) =>
            player.playerId === relicMutationPlayerId(read) && player.withdrawnAtEpochMs === undefined
        );
    }

    compute(attempt: RelicGameMutationService.Attempt): RelicGameMutationService.Computed {
        return computeRelicGameMutation(attempt, this.config.wsOutboundAdmissionNamespace);
    }

    validate(
        attempt: RelicGameMutationService.Attempt,
        computed: RelicGameMutationService.Computed
    ): readonly ComputedDataValidationIssue[] {
        return validateComputedProjection(
            computeRelicGameMutation(attempt, this.config.wsOutboundAdmissionNamespace),
            computed,
            'relic'
        );
    }

    async write(transaction: PSqlSql, computed: RelicGameMutationService.Computed): Promise<void> {
        if (computed.guard !== null) {
            await writeObservedGroupAuthority(transaction, computed.guard);
        }

        if (computed.save !== null) {
            await writeRoomOwnedAppData(transaction, computed.save);
        }
        if (computed.tournamentWrite !== null) {
            await writeTournamentGame(transaction, computed.tournamentWrite);
        }
        await writeAppOutboxInserts(transaction, computed.outboxWrites);
    }
}

export class RelicGameMutationRefusedError extends Error {
    readonly result: RelicGameMutationService.Refusal;

    constructor(result: RelicGameMutationService.Refusal) {
        super(result.message);
        this.name = 'RelicGameMutationRefusedError';
        this.result = result;
    }
}

function authorizeRelicGameMutation(
    read: RelicGameMutationService.Read,
    readOnly = false
): RelicGameMutationService.Refusal | null {
    const { command } = read.ingress;
    const session = read.session;
    if (command.operation === 'tournament-clock') {
        if (read.tournament === null) {
            return refusal(command, {
                code: 'tournament-required',
                message: 'A private tournament attempt is required.',
                httpStatus: 409
            });
        }
    }
    else if (
        session === null || session.sessionId !== command.actor.sessionId ||
        session.clientId !== command.actor.clientId ||
        session.issuedAtEpochMs !== command.actor.issuedAtEpochMs || session.expiresAtEpochMs <= read.attemptAtEpochMs
    ) {
        return refusal(command, {
            code: 'invalid-session',
            message: 'The issued session is no longer active.',
            httpStatus: 401
        });
    }
    const group = observedRelicGroupSnapshot(read);
    if (
        group === null || group.group.status !== 'active' ||
        (group.group.expiresAtEpochMs !== null && group.group.expiresAtEpochMs <= read.attemptAtEpochMs)
    ) {
        return refusal(command, {
            code: 'room-unavailable',
            message: 'The expedition room is no longer available.',
            httpStatus: 404
        });
    }
    if (command.operation === 'tournament-clock') {
        return null;
    }
    if (session === null) {
        throw new TypeError('Authenticated Relic command lacks a session');
    }
    const member = group.members.find((entry) => entry.principalId === session.clientId);
    if (member?.status !== 'active') {
        return refusal(command, {
            code: 'active-membership-required',
            message: 'An active room membership is required.',
            httpStatus: 403
        });
    }
    if (!readOnly && member.role === 'spectator') {
        return refusal(command, {
            code: 'spectator-read-only',
            message: 'Spectators cannot change an expedition.',
            httpStatus: 403
        });
    }
    const guestRefusal = readOnly ? null : relicGuestMutationRefusal(read, member);
    if (guestRefusal !== null) {
        return refusal(command, guestRefusal);
    }
    return authorizeRelicRoomPolicy({ command, session, group, readOnly, now: read.attemptAtEpochMs });
}

function computeRelicGameMutation(
    read: RelicGameMutationService.Attempt,
    admissionNamespace: string
): RelicGameMutationService.Computed {
    const { command } = read.ingress;
    const denial = authorizeRelicGameMutation(read) ?? relicTournamentMutationRefusal(read);
    if (denial !== null) {
        return refused(command, denial);
    }
    const group = read.group;
    if (group === null) {
        throw new TypeError('Authorized Relic mutation lacks its room');
    }
    const previous = read.save.entry === null
        ? null
        : decodeStoredRelicSave(read.save.entry.value, read.save.entry.schemaVersion, command.gameId);
    if (read.tournament !== null && previous === null && command.operation !== 'tournament-clock') {
        return refused(command, {
            code: 'tournament-start-pending',
            message: 'The native tournament start is pending. Retry shortly.',
            httpStatus: 409
        });
    }
    const guard = computeRelicGameGroupGuard(group, read.sessionObservations);
    if (command.operation === 'tournament-clock' && command.clock.phase === 'cancelled') {
        return computeRelicTournamentCancellation({ read, previous, guard, admissionNamespace });
    }
    if (command.operation === 'reset' && previous?.phase === 'finished') {
        return refused(command, {
            code: 'rematch-required',
            message: 'Use Play again to prepare the next expedition together.',
            httpStatus: 409
        });
    }
    if (command.operation === 'ensure' && previous !== null) {
        return {
            result: { status: 'initialized', gameId: command.gameId },
            guard,
            save: null,
            tournamentWrite: null,
            outboxWrites: []
        };
    }
    const scheduledStartRefusal = scheduledRelicStartRefusal(read);
    if (scheduledStartRefusal !== null) {
        return {
            ...refused(command, { ...scheduledStartRefusal, httpStatus: 409 }),
            guard,
            ...computeRelicGamePublications({
                read,
                admissionNamespace,
                participation: toRelicTournamentParticipation(read.tournament),
                previous,
                next: null,
                refusal: scheduledStartRefusal.message
            })
        };
    }
    const missingProposal = evaluateRelicGameProposal(command, previous, read.ingress.initial);
    return missingProposal !== null
        ? refused(command, missingProposal)
        : computeRelicGameTransitionResult({ read, previous, guard, admissionNamespace });
}

function computeRelicGameTransitionResult(
    input: RelicGameMutationService.ComputeInput
): RelicGameMutationService.Computed {
    const { read, previous, guard, admissionNamespace } = input;
    const { command } = read.ingress;
    const transition = computeRelicGameTransition(read, previous);
    if (transition.left !== undefined) {
        return {
            ...refused(command, { code: 'rule-refused', message: transition.left.message, httpStatus: 409 }),
            guard,
            ...computeRelicGamePublications({
                read,
                admissionNamespace,
                participation: toRelicTournamentParticipation(read.tournament),
                previous,
                next: null,
                refusal: transition.left.message
            })
        };
    }
    const next = transition.right;
    if (next === undefined) {
        throw new TypeError('Relic transition lacks its result');
    }
    if (next === previous) {
        return {
            result: { status: 'applied', gameId: command.gameId },
            guard: null,
            save: null,
            tournamentWrite: null,
            outboxWrites: []
        };
    }
    const tournament = computeRelicTournamentChange(read, next);
    const publications = computeRelicGamePublications({
        read,
        admissionNamespace,
        participation: tournament.participation,
        previous: previous ?? read.ingress.initial,
        next,
        refusal: null
    });
    return {
        result: command.operation === 'ensure'
            ? { status: 'initialized', gameId: command.gameId }
            : { status: 'applied', gameId: command.gameId },
        guard,
        ...publications,
        outboxWrites: [...publications.outboxWrites, ...computeRelicTournamentDeadline(read, previous, next)],
        tournamentWrite: tournament.write,
        save: computeRoomOwnedAppDataSave({
            read: read.save,
            value: encodeRelicGameStateAppData(next),
            schemaVersion: 1,
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        })
    };
}

function computeRelicGameGroupGuard(
    group: GroupStateAuthoritativeSnapshot,
    sessionObservations: readonly RelicGameMutationService.SessionObservation[]
): ObservedGroupAuthority {
    return computeObservedGroupAuthority({
        group,
        observations: sessionObservations.flatMap((observation) => [
            {
                namespace: SESSIONS_NAMESPACE,
                key: groupStatePresenceSessionStorageKey({
                    ...group.authorityGuard.groupRef,
                    sessionId: observation.sessionId
                }),
                entry: observation.presence.value?.entry ?? observation.presence.expiredEntry ?? null
            },
            {
                namespace: AUTH_SESSIONS_BY_SESSION_NAMESPACE,
                key: authSessionKey(observation.sessionId),
                entry: observation.authentication.value?.entry ?? observation.authentication.expiredEntry ?? null
            }
        ])
    });
}

function computeRelicGameTransition(
    read: RelicGameMutationService.Read,
    previous: RelicGameState | null
): Either<RelicRuleRefusal, RelicGameState> {
    const { command, initial } = read.ingress;
    const mutationAtEpochMs = Math.max(read.attemptAtEpochMs, (previous?.updatedAtEpochMs ?? -1) + 1);
    if (command.operation === 'tournament-clock') {
        if (previous !== null) {
            return Either.ofRight(advanceRelicTournamentClock(previous, command.clock, mutationAtEpochMs));
        }
        if (command.clock.phase !== 'start' || read.tournament === null) {
            return Either.ofLeft({
                code: 'tournament-not-started',
                message: 'The committed tournament start has not initialized this expedition.'
            });
        }
        return Either.ofRight(
            startRelicTournament(command.gameId, read.tournament.binding.principalIds, mutationAtEpochMs)
        );
    }
    if (command.operation !== 'command') {
        if (initial === null) {
            throw new TypeError('Relic initialization lacks its captured proposal');
        }
        const createdAtEpochMs = Math.max(initial.createdAtEpochMs, (previous?.createdAtEpochMs ?? -1) + 1);
        return Either.ofRight({
            ...initial,
            createdAtEpochMs,
            updatedAtEpochMs: Math.max(initial.updatedAtEpochMs, createdAtEpochMs, mutationAtEpochMs)
        });
    }
    if (command.move === null || read.session === null) {
        throw new TypeError('Relic command lacks its move or issued session');
    }
    const participants = presentRelicParticipants(read);
    const state = previous ?? initial;
    if (state === null) {
        throw new TypeError('Relic command lacks an existing state or captured proposal');
    }
    try {
        return applyRelicCommand(state, {
            ...toRelicCommand(command.move),
            username: computeRelicHunterName(read, state, read.session.username)
        }, {
            senderId: relicMutationPlayerId(read),
            now: mutationAtEpochMs,
            presentPlayerIds: presentRelicPlayerIds(read, participants),
            rematchParticipants: participants,
            ...(command.move.kind === 'start-rematch' && initial !== null ? { nextExpedition: initial } : {})
        }).mapRight((result) => result.state);
    }
    catch (error) {
        throw new Error('Relic rule evaluation failed unexpectedly', { cause: error });
    }
}

/** Native competitors keep account identity across sessions; casual hunters remain session-owned. */
function presentRelicPlayerIds(
    read: RelicGameMutationService.Read,
    participants: readonly RallarGameParticipant[]
): readonly string[] {
    if (read.tournament === null) {
        return participants.map((participant) => participant.sessionId);
    }
    const sessions = new Set(participants.map((participant) => participant.sessionId));
    return [
        ...new Set(read.sessionObservations.flatMap((observation) => {
            const session = observation.authentication.value?.value;
            return sessions.has(observation.sessionId) && session ? [session.clientId] : [];
        }))
    ];
}

function presentRelicParticipants(read: RelicGameMutationService.Read): readonly RallarGameParticipant[] {
    const group = observedRelicGroupSnapshot(read);
    return group === null ? [] : readRallarGameParticipants(group, read.attemptAtEpochMs);
}

/** Point observations override the earlier summary; the first write fences every observed row. */
function observedRelicGroupSnapshot(read: RelicGameMutationService.Read): GroupSnapshot | null {
    const group = read.group?.snapshot;
    if (!group) {
        return null;
    }
    const observedIds = new Set(read.sessionObservations.map((observation) => observation.sessionId));
    const activeSessions = [
        ...group.activeSessions.filter((session) => !observedIds.has(session.sessionId)),
        ...read.sessionObservations.flatMap((observation) => {
            const presence = observation.presence.value?.value;
            const authentication = observation.authentication.value?.value;
            return presence !== undefined && authentication !== undefined &&
                    authentication.clientId === presence.principalId &&
                    authentication.sessionId === presence.sessionId &&
                    authentication.expiresAtEpochMs > read.attemptAtEpochMs
                ? [presence]
                : [];
        })
    ];
    return { ...group, activeSessions };
}

function relicMutationPresenceSessionIds(
    command: RelicGameMutationService.Command,
    previous: RelicGameState | null
): readonly string[] {
    if (previous === null || command.move === null || command.actor === null) {
        return [];
    }
    if (command.move.kind === 'take-keeper' && previous.phase !== 'finished') {
        return previous.adminPlayerId === undefined ? [] : [previous.adminPlayerId];
    }
    if (previous.phase !== 'finished') {
        return [];
    }
    const candidates = previous.rematch?.hunters ?? previous.players;
    return [...new Set([...candidates.map((hunter) => hunter.playerId), command.actor.sessionId])].sort();
}

function refused(
    command: RelicGameMutationService.Command,
    reason: RelicGameMutationService.RefusalReason
): RelicGameMutationService.Computed {
    return {
        result: refusal(command, reason),
        guard: null,
        save: null,
        tournamentWrite: null,
        outboxWrites: []
    };
}

function refusal(
    command: RelicGameMutationService.Command,
    reason: RelicGameMutationService.RefusalReason
): RelicGameMutationService.Refusal {
    return { status: 'refused', gameId: command.gameId, ...reason };
}

export function captureRelicGameCommand(
    value: RelicGameMutationService.CommandInput
): RelicGameMutationService.PlayerCommand {
    if (!['ensure', 'reset', 'command'].includes(value.operation)) {
        throw new TypeError('Public Relic commands cannot admit a server clock');
    }
    const command = decodeRelicGameCommand({
        operation: value.operation,
        gameId: value.gameId,
        requestId: value.requestId,
        actor: value.actor,
        authorization: value.authorization,
        move: value.move === null ? null : captureRelicGameMove(value.move)
    });
    if (command.operation === 'tournament-clock') {
        throw new TypeError('Public Relic commands cannot admit a server clock');
    }
    return command;
}

export function decodeRelicGameCommand(value: unknown): RelicGameMutationService.Command {
    const command = requireRecord(value, 'Relic mutation command');
    if (command.operation === 'tournament-clock') {
        return decodeRelicClockCommand(command);
    }
    requireExactKeys(
        command,
        ['operation', 'gameId', 'requestId', 'actor', 'authorization', 'move'],
        'Relic mutation command'
    );
    const operation = requireOneOf(command.operation, ['ensure', 'reset', 'command'], 'Relic operation');
    const authorization = requireOneOf(command.authorization, ['authenticated', 'group-policy'], 'Relic authorization');
    requireString(command.gameId, 'Relic game ID');
    requireString(command.requestId, 'Relic request ID');
    const actor = requireRecord(command.actor, 'Relic actor');
    requireExactKeys(actor, ['clientId', 'sessionId', 'issuedAtEpochMs'], 'Relic actor');
    requireString(actor.clientId, 'Relic actor principal');
    requireString(actor.sessionId, 'Relic actor session');
    requireEpoch(actor.issuedAtEpochMs, 'Relic actor session issuance');
    const move = command.move === null ? null : decodeRelicGameMove(command.move);
    if (operation === 'command' ? move === null || move.gameId !== command.gameId : move !== null) {
        throw new TypeError('Relic move differs from its operation or game');
    }
    return {
        operation,
        authorization,
        gameId: command.gameId,
        requestId: command.requestId,
        actor: { clientId: actor.clientId, sessionId: actor.sessionId, issuedAtEpochMs: Number(actor.issuedAtEpochMs) },
        move
    };
}

export function decodeRelicGameIngress(value: unknown): RelicGameMutationService.Ingress {
    const ingress = requireRecord(value, 'Relic ingress');
    requireExactKeys(ingress, ['command', 'initial', 'capturedAtEpochMs', 'serverPeerId'], 'Relic ingress');
    const command = decodeRelicGameCommand(ingress.command);
    requireEpoch(ingress.capturedAtEpochMs, 'Relic capture time');
    requireString(ingress.serverPeerId, 'Relic logical server peer');
    if (command.operation === 'tournament-clock' && ingress.initial !== null) {
        throw new TypeError('Server clocks cannot carry an initial-state proposal');
    }
    const initial = ingress.initial === null
        ? null
        : decodeStoredRelicSave(decodeJsonWireValue(ingress.initial), 1, command.gameId);
    return {
        command,
        initial,
        capturedAtEpochMs: Number(ingress.capturedAtEpochMs),
        serverPeerId: ingress.serverPeerId
    };
}

function decodeRelicClockCommand(command: Record<string, unknown>): RelicGameMutationService.ClockCommand {
    requireExactKeys(
        command,
        ['operation', 'gameId', 'requestId', 'actor', 'authorization', 'move', 'clock'],
        'Relic clock command'
    );
    requireString(command.gameId, 'Relic game ID');
    requireString(command.requestId, 'Relic request ID');
    if (command.actor !== null || command.authorization !== 'tournament' || command.move !== null) {
        throw new TypeError('Relic clock cannot impersonate a hunter or carry a move');
    }
    const clock = requireRecord(command.clock, 'Relic tournament clock');
    requireExactKeys(clock, ['phase', 'round', 'dueAtEpochMs'], 'Relic tournament clock');
    const phase = requireOneOf(
        clock.phase,
        ['start', 'cancelled', 'planning', 'review'],
        'Relic tournament clock phase'
    );
    requireEpoch(clock.round, 'Relic tournament round');
    requireEpoch(clock.dueAtEpochMs, 'Relic tournament due time');
    if (clock.round < 1 || clock.round > 10 || phase === 'start' && clock.round !== 1) {
        throw new TypeError('Relic clock round is invalid');
    }
    return {
        operation: 'tournament-clock',
        gameId: command.gameId,
        requestId: command.requestId,
        actor: null,
        authorization: 'tournament',
        move: null,
        clock: { phase, round: clock.round, dueAtEpochMs: clock.dueAtEpochMs }
    };
}

function decodeStoredRelicSave(value: unknown, schemaVersion: number, gameId: string): RelicGameState {
    if (schemaVersion !== 1) {
        throw new TypeError('Unsupported Relic save schema');
    }
    const state = decodeRelicGameStateAppData(decodeJsonWireValue(value));
    if (state.gameId !== gameId || state.roomId !== gameId) {
        throw new TypeError('Relic save identity differs from its room');
    }
    return state;
}
interface RelicRoomPolicyInput {
    readonly command: RelicGameMutationService.Command;
    readonly session: PersistedAuthSession;
    readonly group: GroupSnapshot;
    readonly readOnly: boolean;
    readonly now: number;
}
function authorizeRelicRoomPolicy(
    { command, session, group, readOnly, now }: RelicRoomPolicyInput
): RelicGameMutationService.Refusal | null {
    if (readOnly || command.authorization === 'group-policy') {
        const input = {
            snapshot: group,
            actor: { principalId: session.clientId, sessionId: session.sessionId },
            nowEpochMs: now
        };
        const policy = readOnly ? canReadGroupSnapshot(input) : command.operation === 'reset'
            ? canUpdateGroupSnapshot(input)
            : command.operation === 'command'
            ? canSendGroupMessage({ ...input, senderSessionId: session.sessionId })
            : canReadGroupSnapshot(input);
        if (!policy.allowed) {
            return refusal(command, { code: policy.code, message: policy.message, httpStatus: 403 });
        }
    }
    return null;
}
function evaluateRelicGameProposal(
    command: RelicGameMutationService.Command,
    previous: RelicGameState | null,
    initial: RelicGameState | null
): RelicGameMutationService.Refusal | null {
    if (
        previous === null && command.move !== null &&
        ['leave-expedition', 'take-keeper', 'start-rematch', 'set-rematch-ready', 'set-rematch-round-limit'].includes(
            command.move.kind
        )
    ) {
        return refusal(command, {
            code: 'expedition-unavailable',
            message: 'There is no expedition to continue.',
            httpStatus: 409
        });
    }
    if (
        command.operation !== 'tournament-clock' && (command.operation === 'reset' || previous === null) &&
        initial === null
    ) {
        return refusal(command, {
            code: 'initial-state-missing',
            message: 'No captured expedition proposal is available.',
            httpStatus: 409
        });
    }

    return null;
}

function scheduledRelicStartRefusal(read: RelicGameMutationService.Read) {
    const move = read.ingress.command.move;
    return read.group !== null && (move?.kind === 'start-expedition' || move?.kind === 'start-rematch')
        ? groupSessionStartRefusal(read.group.snapshot.group.metadata, read.attemptAtEpochMs)
        : null;
}
