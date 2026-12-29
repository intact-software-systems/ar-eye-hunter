import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import { readActiveGroupSessionRole } from '@shared/api/group-spectating.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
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
import { SESSIONS_NAMESPACE } from '../rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { groupStatePresenceSessionStorageKey } from '../rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { computeSha256CanonicalJson } from '../rallar-system/protocol/compute-sha256-canonical-json.ts';
import {
    decodeJsonWireValue,
    encodeJsonWireValue,
    type JsonWireValue
} from '../rallar-system/protocol/json-wire-identity.ts';

export interface TemporaryGameTurn<State> {
    readonly state: State | null;
    readonly snapshot: GroupSnapshot;
    readonly sessionId: string;
    readonly revision: number;
    readonly now: number;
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
        readonly close: (state: State) => State;
    };
    readonly acceptConcurrent?: (action: JsonWireValue) => boolean;
}

interface Dependencies {
    readonly outbox: OutboxQueueReader;
    readonly data: RoomOwnedAppData;
    readonly groups: Pick<
        GroupStateRepository,
        'readSnapshotWithAuthorityGuard' | 'readPresenceEntry' | 'readTemporaryGroupDeadline'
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

interface Observation<State> {
    readonly turn: TemporaryGameTurn<State>;
    readonly save: RoomOwnedAppData.Read;
    readonly guard: ObservedGroupAuthority;
    readonly deadline: number;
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
        const read = await this.readGame({ applicationId, workspaceId, groupId: deadline.groupId }, undefined);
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

    private async readGame(
        roomRef: GroupRef,
        guest: RoomGuestRequest | undefined
    ): Promise<Observation<State> | undefined> {
        const { groups, data, now } = this.dependencies;
        const { binding } = this.game;
        const sessionId = guest?.sessionId ?? '';
        const saves = await data.read(roomRef);
        const save = saves.find(({ key }) =>
            key.namespace === binding.namespace && key.storeName === binding.storeName
        );
        if (!save || (save.entry && save.entry.schemaVersion !== 1)) {
            throw new TypeError('Game store unavailable');
        }
        const state = save.entry ? this.game.decode(save.entry.value, roomRef) : null;
        const group = await groups.readSnapshotWithAuthorityGuard(roomRef);
        if (!group?.snapshot.group.temporaryPlayerRoom || !isSameGroupRef(group.snapshot.group, roomRef)) {
            return undefined;
        }
        const deadline = await groups.readTemporaryGroupDeadline({
            group: group.snapshot.group,
            now: now(),
            expectedRevision: group.authorityGuard.entry.revision,
            event: undefined
        });
        if (!deadline) {
            return undefined;
        }
        const presence = await Promise.all(group.snapshot.activeSessions.map(async (session) => {
            const ref = { ...roomRef, sessionId: session.sessionId };
            const entry = await groups.readPresenceEntry(ref);
            return {
                session: entry.value?.value,
                observation: {
                    namespace: SESSIONS_NAMESPACE,
                    key: groupStatePresenceSessionStorageKey(ref),
                    entry: entry.value?.entry ?? entry.expiredEntry ?? null
                }
            };
        }));
        const activeSessions = presence.flatMap((row) => row.session ? [row.session] : []);
        const snapshot = { ...group.snapshot, activeSessions };
        const at = now();
        if (at >= deadline || guest && !canView(guest, snapshot, at)) {
            return undefined;
        }
        const guard = computeObservedGroupAuthority({ group, observations: presence.map((row) => row.observation) });
        const turn = { state, snapshot, sessionId, revision: save.entry ? save.entry.revision + 1 : 0, now: at };
        return {
            turn,
            save,
            guard,
            deadline: Math.min(
                deadline,
                ...activeSessions.filter((session) => session.expiresAtEpochMs > at).map((session) =>
                    session.expiresAtEpochMs
                )
            )
        };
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
    return !guest.seatBinding && resolveRoomGuestSeat(guest, snapshot, now) === 'room' &&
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
    const save = computeRoomOwnedAppDataSave({
        read: read.save,
        value: encodeJsonWireValue(game.clock.close(read.turn.state)),
        schemaVersion: 1,
        expireAtTimestamp: read.turn.snapshot.group.expiresAtEpochMs!
    });
    return { save, signals: [] };
}
