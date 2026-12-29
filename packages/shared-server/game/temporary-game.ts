import {
    requireEpoch,
    requireExactKeys,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import type { Either } from '@shared/resilience/Either.ts';

import {
    computeRoomOwnedAppDataSave,
    RoomOwnedAppData,
    writeRoomOwnedAppData
} from '../app-data/room-owned-app-data.ts';
import { authorizationDenied } from '../http/request-auth-service.ts';
import type { RoomGuestRequest } from '../http/room-guest-request.ts';
import type { PSqlSql } from '../postgres/p-sql-sql.ts';
import type { RallarServerAppInbox } from '../rallar-server/rallar-server-app-inbox.ts';
import type { AppInboxMessageContext } from '../rallar-system/app-inbox/app-inbox-contracts.ts';
import { validateComputedProjection } from '../rallar-system/computed-data-validation.ts';
import {
    writeObservedGroupAuthority,
    type ObservedGroupAuthority
} from '../rallar-system/group-state/persistence/aggregate/observed-group-authority.ts';
import { computeSha256CanonicalJson } from '../rallar-system/protocol/compute-sha256-canonical-json.ts';
import {
    decodeJsonWireValue,
    encodeJsonWireValue,
    type JsonWireValue
} from '../rallar-system/protocol/json-wire-identity.ts';

import { canView, readGame, type GameReadDependencies, type Observation } from './read-game.ts';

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
    readonly publication?: (turn: TemporaryGameTurn<State>) => TemporaryGameProjection | null;
    readonly acceptConcurrent?: (action: JsonWireValue) => boolean;
}

interface Dependencies extends GameReadDependencies {
    readonly appInbox: RallarServerAppInbox;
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

interface Transition {
    readonly receipt: Receipt;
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
    }

    async readView(guest: RoomGuestRequest) {
        const observation = await readGame(this.game, this.dependencies, guest.roomRef, guest);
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
                guest.sessionId,
                now,
                guest.clientId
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
        if (!await readGame(this.game, this.dependencies, guest.roomRef, guest)) {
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
        const read = await readGame(this.game, this.dependencies, roomRef, undefined);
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

    private async applyTurn(command: Command, context: AppInboxMessageContext<Receipt>) {
        const { applicationId, workspaceId } = this.game.binding;
        const { groupId, clientId, sessionId } = command;
        const roomRef = { applicationId, workspaceId, groupId };
        const read = await readGame(this.game, this.dependencies, roomRef, { roomRef, clientId, sessionId });
        const computed = computeTransition(this.game, command, read);
        const issues = validateComputedProjection(computeTransition(this.game, command, read), computed, 'game');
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

function computeTransition<State>(
    game: TemporaryGame<State>,
    command: Command,
    read: Observation<State> | undefined
): Transition {
    const { requestId, revision, action, facts } = command;
    if (
        !read ||
        !readRallarGameParticipants(read.turn.snapshot, read.turn.now).some((player) =>
            player.sessionId === command.sessionId
        )
    ) {
        return { receipt: { requestId, revision, error: 'An active player is required.' }, save: null };
    }
    const { turn } = read;
    if (revision > turn.revision || (revision !== turn.revision && !game.acceptConcurrent?.(action))) {
        return {
            receipt: { requestId, revision: turn.revision, error: 'The game changed. Check your turn.' },
            save: null
        };
    }
    const decision = game.compute(turn, action, facts);
    if (decision.right === undefined) {
        return { receipt: { requestId, revision: turn.revision, error: decision.left! }, save: null };
    }
    const save = computeRoomOwnedAppDataSave({
        read: read.save,
        value: encodeJsonWireValue(decision.right),
        schemaVersion: 1,
        expireAtTimestamp: turn.snapshot.group.expiresAtEpochMs!
    });
    return { receipt: { requestId, revision: turn.revision + 1, error: null }, save };
}

async function writeTransition(transaction: PSqlSql, guard: ObservedGroupAuthority | undefined, computed: Transition) {
    if (guard && computed.save) {
        await writeObservedGroupAuthority(transaction, guard);
        await writeRoomOwnedAppData(transaction, computed.save);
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
