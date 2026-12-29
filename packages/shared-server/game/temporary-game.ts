import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';
import type { Group, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import type { Either } from '@shared/resilience/Either.ts';
import type { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';
import { writeAppOutboxInserts, type AppOutboxInsert } from '../rallar-system/app-outbox/app-outbox-insert.ts';
import {
    computeTemporaryGameDeadline,
    registerTemporaryGameDeadline,
    type TemporaryGameDeadline
} from './temporary-game-deadline.ts';

import {
    computeRoomOwnedAppDataSave,
    RoomOwnedAppData,
    writeRoomOwnedAppData
} from '../app-data/room-owned-app-data.ts';
import { authorizationDenied } from '../http/request-auth-service.ts';
import { resolveRoomGuestSeat, type RoomGuestRequest } from '../http/room-guest-request.ts';
import type { PSqlSql } from '../postgres/p-sql-sql.ts';
import type { RallarServerAppInbox } from '../rallar-server/rallar-server-app-inbox.ts';
import type { AppInboxMessageContext } from '../rallar-system/app-inbox/app-inbox-contracts.ts';
import { validateComputedProjection } from '../rallar-system/computed-data-validation.ts';
import {
    computeObservedGroupAuthority,
    writeObservedGroupAuthority,
    type ObservedGroupAuthority
} from '../rallar-system/group-state/persistence/aggregate/observed-group-authority.ts';
import type { GroupStateRepository } from '../rallar-system/group-state/persistence/group-state-repository.ts';
import {
    GROUPS_NAMESPACE,
    SESSIONS_NAMESPACE
} from '../rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { groupStatePresenceSessionStorageKey } from '../rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { computeSha256CanonicalJson } from '../rallar-system/protocol/compute-sha256-canonical-json.ts';
import {
    decodeJsonWireValue,
    encodeJsonWireValue,
    type JsonWireValue
} from '../rallar-system/protocol/json-wire-identity.ts';
import type { RuntimeStateObservation } from '../runtime-state/observation/runtime-state-observation.ts';
import { RuntimeStateWriteConflictError } from '../runtime-state/optimistic-runtime-state-write.ts';

export interface TemporaryGameTurn<State> {
    readonly state: State | null;
    readonly snapshot: GroupSnapshot;
    readonly sessionId: string;
    readonly revision: number;
    readonly now: number;
}

export interface TemporaryGameProjection {
    readonly matchId: string;
    readonly started: number;
    readonly sessionIds: readonly string[];
    readonly view: object;
}

export interface TemporaryGame<State> {
    readonly binding: RoomOwnedAppData.Binding;
    readonly decode: (raw: JsonWireValue, roomRef: GroupRef) => State;
    readonly materialize: (action: JsonWireValue) => JsonWireValue;
    readonly compute: (
        turn: TemporaryGameTurn<State>,
        action: JsonWireValue,
        facts: JsonWireValue
    ) => Either<string, State>;
    readonly view: (turn: TemporaryGameTurn<State>) => object;
    readonly clock?: {
        readonly deadline: (state: State) => TemporaryGameDeadline | null;
        readonly close: (state: State, snapshot: GroupSnapshot) => State | null;
    };
    readonly publication?: (turn: TemporaryGameTurn<State>) => TemporaryGameProjection | null;
    readonly acceptConcurrent?: (action: JsonWireValue) => boolean;
}

interface Dependencies {
    readonly outbox: OutboxQueueReader;
    readonly data: RoomOwnedAppData;
    readonly groups: Pick<
        GroupStateRepository,
        | 'readSnapshotWithAuthorityGuard'
        | 'readPresenceEntry'
        | 'readTemporaryGroupDeadline'
        | 'readCourtDestinationAccess'
    >;
    readonly appInbox: RallarServerAppInbox;
    readonly now: () => number;
}

interface Command {
    readonly groupId: string;
    readonly clientId: string;
    readonly sessionId: string;
    readonly requestId: string;
    readonly revision: number;
    readonly action: JsonWireValue;
    readonly facts: JsonWireValue;
}

interface Receipt {
    readonly requestId: string;
    readonly revision: number;
    readonly error: string | null;
}

type GameRequester = RoomGuestRequest | 'deadline' | 'publication';

interface Observation<State> {
    readonly turn: TemporaryGameTurn<State>;
    readonly save: RoomOwnedAppData.Read;
    readonly guard: ObservedGroupAuthority;
    readonly deadline: number;
    readonly observations: readonly RuntimeStateObservation[];
}

interface Transition extends TransitionWrite {
    readonly receipt: Receipt;
}

interface TransitionWrite {
    readonly signals: readonly AppOutboxInsert[];
    readonly save: RoomOwnedAppData.Write | null;
}

export class TemporaryGameService<State> {
    private readonly dependencies: Dependencies;
    private readonly game: TemporaryGame<State>;
    private readonly operation: RallarServerAppInbox.Operation<Command, Receipt>;

    constructor(game: TemporaryGame<State>, dependencies: Dependencies) {
        this.game = game;
        this.dependencies = dependencies;
        this.operation = dependencies.appInbox.register<Command, Receipt>({
            type: `app:${game.binding.applicationId}:turn`,
            decodeEnvelope: ({ data }) => decodeCommand(data),
            encodeEnvelope: (command) => ({ data: { ...command } }),
            toBinding: (command) => ({
                contextId: computeSha256CanonicalJson([game.binding.workspaceId, command.groupId, command.sessionId]),
                resourceId: command.requestId
            }),
            toLogicalCommand: (command) => ({ ...command, facts: null }),
            materialize: (command) => ({ ...command, facts: game.materialize(command.action) }),
            encodeResult: (receipt) => ({ ...receipt }),
            decodeResult: decodeReceipt,
            writeQueuedCommand: (command, context) => this.applyTurn(command, context)
        });
        if (game.clock) {
            registerTemporaryGameDeadline({
                ...dependencies,
                applicationId: game.binding.applicationId,
                close: (deadline, context) => this.closeDeadline(deadline, context)
            });
        }
    }

    private async closeDeadline(deadline: TemporaryGameDeadline, context: AppInboxMessageContext<boolean>) {
        const { applicationId, workspaceId } = this.game.binding;
        const read = await this.readGame({ applicationId, workspaceId, groupId: deadline.groupId }, 'deadline');
        const computed = computeClosure(this.game, deadline, read);
        const issues = validateComputedProjection(computeClosure(this.game, deadline, read), computed, 'closure');
        if (issues.length) {
            throw issues[0].cause;
        }
        return this.dependencies.appInbox.commit(context, !!computed.save, {
            validBeforeEpochMs: read?.deadline ?? null,
            timing: null,
            write: (transaction) => writeTransition(transaction, read?.guard, computed)
        });
    }

    async readView(guest: RoomGuestRequest) {
        const observation = await this.readGame(guest.roomRef, guest);
        if (!observation) {
            throw authorizationDenied('This game session is unavailable.');
        }
        const current = await this.dependencies.groups.readSnapshotWithAuthorityGuard(guest.roomRef);
        const now = this.dependencies.now();
        if (
            !current || current.authorityGuard.entry.revision !== observation.guard.expectedRevision ||
            now >= observation.deadline || !canView(guest, current.snapshot, now)
        ) {
            throw authorizationDenied('The guest seat changed during refresh.');
        }
        if (current.snapshot.group.eventRoom?.destination) {
            const access = await this.dependencies.groups.readCourtDestinationAccess(
                current.snapshot.group,
                now,
                guest
            );
            const delivered = this.dependencies.now();
            if (!access || delivered >= Math.min(access.deadline, observation.deadline)) {
                throw authorizationDenied('This event assignment has ended.');
            }
        }
        return { revision: observation.turn.revision, view: this.game.view(observation.turn) };
    }

    async submit(
        guest: RoomGuestRequest,
        request: { requestId: string; traceId: string; revision: number; action: JsonWireValue; }
    ) {
        const { sessionId, clientId, roomRef } = guest;
        const { traceId, ...input } = request;
        if (!await this.readGame(guest.roomRef, guest)) {
            throw authorizationDenied('This game session is unavailable.');
        }
        return this.operation.submit({
            traceId,
            command: { ...input, groupId: roomRef.groupId, sessionId, clientId, facts: null }
        });
    }

    async readPublication(roomRef: GroupRef) {
        if (
            !this.game.publication || roomRef.applicationId !== this.game.binding.applicationId ||
            roomRef.workspaceId !== this.game.binding.workspaceId
        ) {
            return null;
        }
        const read = await this.readGame(roomRef, 'publication');
        if (!read || read.turn.snapshot.group.eventRoom) {
            return null;
        }
        const projection = this.game.publication(read.turn);
        if (!projection) {
            return null;
        }
        const { guard, deadline, observations, turn: { snapshot, now } } = read;
        return { projection, snapshot, now, guard, deadline, observations };
    }

    private async readGame(
        roomRef: GroupRef,
        requester: GameRequester
    ): Promise<Observation<State> | undefined> {
        const { groups, data, now } = this.dependencies;
        const { binding } = this.game;
        const guest = typeof requester === 'string' ? undefined : requester;
        // Every turn advances this guard. Capture it before the save so a concurrent turn invalidates the read.
        const group = await groups.readSnapshotWithAuthorityGuard(roomRef);
        if (!group || !isSameGroupRef(group.snapshot.group, roomRef)) {
            return undefined;
        }
        const access = await this.readGameAccess(group.snapshot.group, group.authorityGuard.entry.revision, requester);
        if (!access) {
            return undefined;
        }
        const saves = await data.read(roomRef);
        const save = saves.find(({ key }) =>
            key.namespace === binding.namespace && key.storeName === binding.storeName
        );
        if (!save || (save.entry && save.entry.schemaVersion !== 1)) {
            throw new TypeError('Game store unavailable');
        }
        const state = save.entry ? this.game.decode(save.entry.value, roomRef) : null;
        const presence = await this.readPresence(roomRef, group.snapshot);
        const activeSessions = presence.flatMap((row) => row.session ? [row.session] : []);
        const snapshot = { ...group.snapshot, activeSessions };
        const at = now();
        // The first return window can end while players keep the room alive. Redeliver the sole timer signal.
        if (requester === 'deadline' && at >= access.deadline) {
            throw new RuntimeStateWriteConflictError();
        }
        if (at >= access.deadline || guest && !canView(guest, snapshot, at)) {
            return undefined;
        }
        const observations = [...access.observations, ...presence.map((row) => row.observation)];
        const guard = computeObservedGroupAuthority({ group, observations });
        return {
            turn: {
                state,
                snapshot,
                sessionId: guest?.sessionId ?? '',
                revision: save.entry ? save.entry.revision + 1 : 0,
                now: at
            },
            save,
            guard,
            observations: [
                { namespace: GROUPS_NAMESPACE, key: guard.key, entry: group.authorityGuard.entry },
                ...observations
            ],
            deadline: Math.min(
                access.deadline,
                ...activeSessions.filter((row) => row.expiresAtEpochMs > at).map((row) => row.expiresAtEpochMs)
            )
        };
    }

    private async readGameAccess(group: Group, expectedRevision: number, requester: GameRequester) {
        const { groups, now } = this.dependencies;
        if (group.eventRoom) {
            if (requester === 'publication' || !group.eventRoom.destination) {
                return null;
            }
            return groups.readCourtDestinationAccess(group, now(), requester);
        }
        if (!group.temporaryPlayerRoom) {
            return null;
        }
        const deadline = await groups.readTemporaryGroupDeadline({
            group,
            now: now(),
            expectedRevision,
            event: undefined
        });
        return deadline === null ? null : { deadline, observations: [] };
    }

    private async readPresence(roomRef: GroupRef, snapshot: GroupSnapshot) {
        return Promise.all(snapshot.activeSessions.map(async (session) => {
            const ref = { ...roomRef, sessionId: session.sessionId };
            const entry = await this.dependencies.groups.readPresenceEntry(ref);
            return {
                session: entry.value?.value,
                observation: {
                    namespace: SESSIONS_NAMESPACE,
                    key: groupStatePresenceSessionStorageKey(ref),
                    entry: entry.value?.entry ?? entry.expiredEntry ?? null
                }
            };
        }));
    }

    private async applyTurn(command: Command, context: AppInboxMessageContext<Receipt>) {
        const { applicationId, workspaceId } = this.game.binding;
        const { groupId, clientId, sessionId } = command;
        const roomRef = { applicationId, workspaceId, groupId };
        const read = await this.readGame(roomRef, { roomRef, clientId, sessionId });
        const computed = computeTransition(this.game, command, read, context.message.id.traceId);
        const issues = validateComputedProjection(
            computeTransition(this.game, command, read, context.message.id.traceId),
            computed,
            'game'
        );
        if (issues.length) {
            throw issues[0].cause;
        }
        return this.dependencies.appInbox.commit(context, computed.receipt, {
            validBeforeEpochMs: read?.deadline ?? null,
            timing: null,
            write: (transaction) => writeTransition(transaction, read?.guard, computed)
        });
    }
}

function canView(guest: RoomGuestRequest, snapshot: GroupSnapshot, now: number): boolean {
    return (!guest.seatBinding || guest.seatBinding === 'court' && !!snapshot.group.eventRoom?.destination) &&
        resolveRoomGuestSeat(guest, snapshot, now) === 'room' &&
        snapshot.activeSessions.some((session) =>
            session.sessionId === guest.sessionId && session.principalId === guest.clientId
        ) &&
        readActiveGroupSessionRole(snapshot, guest.sessionId, now) !== undefined;
}

function computeTransition<State>(
    game: TemporaryGame<State>,
    command: Command,
    read: Observation<State> | undefined,
    traceId: string
): Transition {
    const { requestId, revision, action, facts } = command;
    if (
        !read ||
        !readRallarGameParticipants(read.turn.snapshot, read.turn.now).some((player) =>
            player.sessionId === command.sessionId
        )
    ) {
        return { receipt: { requestId, revision, error: 'An active player is required.' }, signals: [], save: null };
    }
    const { turn } = read;
    if (revision > turn.revision || (revision !== turn.revision && !game.acceptConcurrent?.(action))) {
        return {
            receipt: { requestId, revision: turn.revision, error: 'The game changed. Check your turn.' },
            signals: [],
            save: null
        };
    }
    const decision = game.compute(turn, action, facts);
    if (decision.right === undefined) {
        return { receipt: { requestId, revision: turn.revision, error: decision.left! }, signals: [], save: null };
    }
    const save = computeRoomOwnedAppDataSave({
        read: read.save,
        value: encodeJsonWireValue(decision.right),
        schemaVersion: 1,
        expireAtTimestamp: turn.snapshot.group.expiresAtEpochMs!
    });
    const deadline = game.clock?.deadline(decision.right);
    const prior = turn.state && game.clock?.deadline(turn.state);
    const signals = deadline && prior?.occurrence !== deadline.occurrence
        ? [computeTemporaryGameDeadline({
            applicationId: game.binding.applicationId,
            deadline,
            now: turn.now,
            traceId
        })]
        : [];
    return { receipt: { requestId, revision: turn.revision + 1, error: null }, save, signals };
}

async function writeTransition(
    transaction: PSqlSql,
    guard: ObservedGroupAuthority | undefined,
    computed: TransitionWrite
) {
    if (guard && computed.save) {
        await writeObservedGroupAuthority(transaction, guard);
        await writeRoomOwnedAppData(transaction, computed.save);
        await writeAppOutboxInserts(transaction, computed.signals);
    }
}

function decodeCommand(data: JsonWireValue): Command {
    const value = requireRecord(data, 'Game turn');
    requireExactKeys(
        value,
        ['groupId', 'sessionId', 'clientId', 'requestId', 'revision', 'action', 'facts'],
        'Game turn'
    );
    const { groupId, sessionId, clientId, requestId, revision } = value;
    requireString(groupId, 'Room');
    requireString(sessionId, 'Session');
    requireString(clientId, 'Guest');
    requireString(requestId, 'Request');
    requireEpoch(revision, 'Revision');
    return {
        groupId,
        sessionId,
        clientId,
        requestId,
        revision,
        action: decodeJsonWireValue(value.action),
        facts: decodeJsonWireValue(value.facts)
    };
}

function decodeReceipt(data: JsonWireValue, command: Command): Receipt {
    const value = requireRecord(data, 'Game receipt');
    requireExactKeys(value, ['requestId', 'revision', 'error'], 'Game receipt');
    const { requestId, revision, error } = value;
    requireEpoch(revision, 'Revision');
    if (
        requestId !== command.requestId || (error !== null && typeof error !== 'string') ||
        revision < command.revision && error === null
    ) {
        throw new TypeError('Invalid game receipt');
    }
    return { requestId, revision, error };
}

function computeClosure<State>(
    game: TemporaryGame<State>,
    deadline: TemporaryGameDeadline,
    read: Observation<State> | undefined
): TransitionWrite {
    if (!read?.turn.state || !game.clock) {
        return { save: null, signals: [] };
    }
    const current = game.clock.deadline(read.turn.state);
    if (
        !current || current.occurrence !== deadline.occurrence || current.groupId !== deadline.groupId ||
        current.due !== deadline.due
    ) {
        return { save: null, signals: [] };
    }
    if (read.turn.now < deadline.due) {
        throw new Error('Game deadline not yet due');
    }
    const closed = game.clock.close(read.turn.state, read.turn.snapshot);
    if (closed === null) {
        return { save: null, signals: [] };
    }
    const save = computeRoomOwnedAppDataSave({
        read: read.save,
        value: encodeJsonWireValue(closed),
        schemaVersion: 1,
        expireAtTimestamp: read.turn.snapshot.group.expiresAtEpochMs!
    });
    return { save, signals: [] };
}
