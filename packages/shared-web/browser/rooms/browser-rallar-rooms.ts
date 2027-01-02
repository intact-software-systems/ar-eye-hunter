import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RallarStateEventListener } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '@shared-web/browser/messages/rallar-message-operations.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarScopedOperationOptions } from '@shared-web/browser/rallar-connection-facade.ts';
import {
    toRallarCommandOptions,
    toRallarWorkflowPolicies,
    type RallarOperationOptions
} from '@shared-web/browser/rallar-operation-options.ts';
import type { RallarRealtimeFacade, RallarWsFacade } from '@shared-web/browser/rallar-realtime-facade.ts';
import type {
    RallarOnChangeOptions,
    RallarReplayEventsResult,
    RallarStateListener,
    RallarUnsubscribe
} from '@shared-web/browser/rallar-shared-contracts.ts';
import { throwRallarValidationIssue } from '@shared-web/browser/rooms/rallar-room-validation.ts';
import type { RallarAuthFacade } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { RallarStateSnapshotAcceptanceInput } from '@shared-web/browser/state-cache/rallar-state-store.ts';
import { acceptAuthoritativeGroupLeaseAdvance } from '@shared-web/browser/state-cache/state-cache-snapshot-adoption.ts';
import {
    hydrateGroupTopologyOverlays,
    type GroupTopologyReadThroughOutcome
} from '@shared-web/browser/state-read/hydrate-group-topology-overlays.ts';
import { readStateGroupSnapshot, type StateGroupSnapshotRead } from '@shared-web/browser/state-read/point-read.ts';
import { refreshStateSnapshots } from '@shared-web/browser/state-read/refresh-state-snapshots.ts';
import { listStateGroupDirectory } from '@shared-web/browser/state-read/state-snapshot-http-api.ts';
import { requireStateWorkflowResult } from '@shared-web/browser/state-read/state-workflow-support.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { toGroupRefFromScope, toStateScope } from '@shared/api/api-type-utils.ts';
import type { GroupDirectoryPage, GroupDirectoryRequest } from '@shared/api/group-directory/group-directory-types.ts';
import type { GroupPublicationTopicPermissions } from '@shared/api/group-publication/group-publication-grants.ts';
import type { GroupPresencePublicationKey } from '@shared/api/group-types.ts';
import type { GroupMove } from '@shared/api/mutation/group-move.ts';
import type { QuickJoinGroupResult } from '@shared/api/mutation/group-quick-join.ts';
import { Command } from '@shared/cache/Command.ts';
import { CommandsOrchestrator } from '@shared/cache/CommandsOrchestrator.ts';
import {
    findGroupStateSnapshotByRef,
    findLastGroupStateSnapshotByRef,
    refreshGroupStateSnapshotIfUnchanged,
    waitForGroupStateSnapshotChangesIdle
} from '@shared/repository/group-state-snapshots-repository.ts';
import { clearDeniedRoomIfUnchanged, removeMissingRoomSnapshot } from '../state-read/reconciliation.ts';
import { watchRoomAccess, type RoomAccessObservation } from '../state-read/watch-room-access.ts';

import {
    createRoomCheckpointOperations,
    type RoomCheckpointOperations
} from '../director/room-checkpoint-operations.ts';
import { createRoomDirectorOperations, type RoomDirectorOperations } from '../director/room-director-operations.ts';
import { createAndJoinRoom, createAndSwitchRoom } from './create-and-join-room.ts';
import type { RoomFormationServiceDependencies } from './formation/command-room-formation.ts';
import { createRoomFormation } from './formation/create-room-formation.ts';
import type { RallarRoomFormation } from './formation/rallar-room-formation-contracts.ts';
import type { RallarRoomLayoutSlotsPort } from './formation/room-layout-slots.ts';
import {
    activateGroupMove,
    enterRoom,
    joinRoom,
    quickJoinRoom,
    type RoomPresenceDependencies
} from './join-room.ts';
import { leaveRoom, leaveRoomToEnd, type LeaveRoomForGoodInput } from './leave-room.ts';
import type {
    RallarCreateRoomInput,
    RallarJoinRoomInput,
    RallarJoinRoomOptions,
    RallarLeaveRoomOptions,
    RallarListRoomEventsInput,
    RallarQuickJoinRoomInput,
    RallarReplayRoomEventsInput,
    RallarRoomEventOptions,
    RallarRoomGovernanceOptions,
    RallarRoomInviteOptions,
    RallarRoomJoinCodeOptions,
    RallarRoomLifecycleOptions,
    RallarRoomPresenceRestoreEvent,
    RallarRoomPresenceWaitOptions,
    RallarRoomPresenceWaitResult,
    RallarRoomSession,
    RallarRoomState,
    RallarRoomSummary,
    RallarRoomTargetInput,
    RallarRoomTopicMember,
    RallarSetRoomMemberRoleInput,
    RallarUpdateRoomInput
} from './rallar-room-contracts.ts';
import { readRoomMembershipRevocation } from './read-room-membership-revocation.ts';
import type { RallarRoomEventsPort } from './room-events.ts';
import type {
    GroupEvent,
    GroupJoinCodeResponse,
    GroupRef,
    GroupSnapshot,
    StateEventPage,
    StateScope
} from './room-group-state-translation.ts';
import {
    acceptRoomInvite,
    banRoomMember,
    createRoomInvite,
    removeRoomMember,
    revokeRoomInvite,
    rotateRoomJoinCode,
    setRoomMemberRole,
    transferRoomOwnership,
    unbanRoomMember
} from './room-membership.ts';
import { waitForRoomPresence } from './room-presence.ts';
import { captureRoomSession } from './room-session-fence.ts';
import { createRoomSession } from './room-session.ts';
import type { RallarRoomStateStorePort } from './room-state-store.ts';
import { toJoinRoomTarget } from './room-target.ts';
import { createRoomTimeOperations, type RoomTimeOperations } from './time/room-time-operations.ts';
import { grantRoomTopic, revokeRoomTopic } from './topic-grants/room-topic-grant-workflows.ts';
import {
    archiveRoom,
    deleteRoom,
    updateRoom,
    updateRoomMetadata
} from './update-room.ts';

export interface CreateBrowserRallarRoomsInput {
    /** Runs a change that enters or leaves the named groups, beside the rooms any change may leave unnamed. */
    readonly changeRoom: <T>(groupIds: readonly string[], operation: () => Promise<T>) => Promise<T>;
    readonly onPresenceRestore: (listener: (event: RallarRoomPresenceRestoreEvent) => void) => RallarUnsubscribe;
    readonly stateStore: RallarRoomStateStorePort;
    readonly roomEvents: RallarRoomEventsPort;
    readonly ws: Pick<RallarWsFacade, 'onLifecycle' | 'status'>;
    readonly auth: Pick<RallarAuthFacade, 'onChange'>;
    readonly messages: RallarMessagesOperations;
    readonly realtime: RallarRealtimeFacade;
    readonly connect: (options?: RallarOperationOptions) => Promise<ApiMiddleware>;
    readonly requireSession: () => AuthSession;
    readonly readEarliestServerEpochMs: () => number | undefined;
    readonly readPublicationKey: () => Promise<GroupPresencePublicationKey | null>;
    readonly readSession: () => AuthSession | undefined;
    readonly resolveOperationOptions: <T extends RallarOperationOptions>(options: T) => T & RallarOperationOptions;
    readonly resolveOperationScope: (scope?: StateScope) => StateScope | undefined;
    readonly resolveDefaultRoom: () => string | GroupRef | undefined;
    readonly resolveDefaultRoomRef: () => GroupRef | undefined;
    readonly runAuthAwareOperation: <T>(operation: () => Promise<T>) => Promise<T>;
    readonly runRoomLeave: LeaveRoomForGoodInput['runRoomLeave'];
    readonly acceptSnapshots: (input: RallarStateSnapshotAcceptanceInput) => Promise<void>;
    readonly withdrawPresence: LeaveRoomForGoodInput['withdrawPresence'];
    readonly departKeptRoom: LeaveRoomForGoodInput['departKeptRoom'];
    readonly roomLayoutSlots: RallarRoomLayoutSlotsPort;
}

export interface BrowserRallarRooms extends RoomTimeOperations, RoomDirectorOperations, RoomCheckpointOperations {
    watchAccess(
        room: GroupRef,
        listener: (access: RoomAccessObservation) => void,
        options?: { readonly signal?: AbortSignal; }
    ): RallarUnsubscribe;
    state(): RallarRoomState;
    list(): readonly RallarRoomSummary[];
    refresh(input?: StateScope | RallarScopedOperationOptions): Promise<RallarRoomState>;
    directory(request?: GroupDirectoryRequest, options?: RallarScopedOperationOptions): Promise<GroupDirectoryPage>;
    listEvents(input: RallarListRoomEventsInput): Promise<readonly GroupEvent[]>;
    listEventPage(input: RallarListRoomEventsInput): Promise<StateEventPage<GroupEvent>>;
    replayEvents(
        input: RallarReplayRoomEventsInput,
        listener?: RallarStateEventListener<GroupEvent>
    ): Promise<RallarReplayEventsResult<GroupEvent>>;
    create(input: string | RallarCreateRoomInput): Promise<GroupSnapshot>;
    createAndSwitch(input: string | RallarCreateRoomInput): Promise<GroupSnapshot>;
    join(room: string | GroupRef | RallarJoinRoomInput, options?: RallarJoinRoomOptions): Promise<GroupSnapshot>;
    watch(room: string | GroupRef | RallarJoinRoomInput, options?: RallarJoinRoomOptions): Promise<GroupSnapshot>;
    activateMove(move: GroupMove, options?: RallarOperationOptions): Promise<GroupSnapshot>;
    quickJoin(input?: RallarQuickJoinRoomInput): Promise<QuickJoinGroupResult>;
    enter(room: string | GroupRef | RallarJoinRoomInput, options?: RallarJoinRoomOptions): Promise<RallarRoomSession>;
    session(room?: string | GroupRef): RallarRoomSession;
    formation(room?: string | GroupRef): RallarRoomFormation;
    leave(input?: string | RallarLeaveRoomOptions): Promise<GroupSnapshot | undefined>;
    update(input: RallarUpdateRoomInput): Promise<GroupSnapshot>;
    archive(
        room: string | GroupRef | RallarRoomTargetInput,
        options?: RallarRoomLifecycleOptions
    ): Promise<GroupSnapshot>;
    delete(
        room: string | GroupRef | RallarRoomTargetInput,
        options?: RallarRoomLifecycleOptions
    ): Promise<GroupSnapshot>;
    invite(
        room: string | GroupRef | RallarRoomTargetInput,
        principalId: string,
        options?: RallarRoomInviteOptions
    ): Promise<GroupSnapshot>;
    acceptInvite(
        room: string | GroupRef | RallarRoomTargetInput,
        options?: RallarScopedOperationOptions
    ): Promise<GroupSnapshot>;
    revokeInvite(
        room: string | GroupRef | RallarRoomTargetInput,
        principalId: string,
        options?: RallarRoomGovernanceOptions
    ): Promise<GroupSnapshot>;
    rotateJoinCode(
        room: string | GroupRef | RallarRoomTargetInput,
        options?: RallarRoomJoinCodeOptions
    ): Promise<GroupJoinCodeResponse>;
    removeMember(
        room: string | GroupRef | RallarRoomTargetInput,
        principalId: string,
        options?: RallarRoomGovernanceOptions
    ): Promise<GroupSnapshot>;
    banMember(
        room: string | GroupRef | RallarRoomTargetInput,
        principalId: string,
        options?: RallarRoomGovernanceOptions
    ): Promise<GroupSnapshot>;
    unbanMember(
        room: string | GroupRef | RallarRoomTargetInput,
        principalId: string,
        options?: RallarRoomGovernanceOptions
    ): Promise<GroupSnapshot>;
    setMemberRole(input: RallarSetRoomMemberRoleInput): Promise<GroupSnapshot>;
    grantTopic(
        member: RallarRoomTopicMember,
        topicId: string,
        permissions: GroupPublicationTopicPermissions
    ): Promise<GroupSnapshot>;
    /** Takes back each permission that is `true`; the member keeps the other. */
    revokeTopic(
        member: RallarRoomTopicMember,
        topicId: string,
        permissions: GroupPublicationTopicPermissions
    ): Promise<GroupSnapshot>;
    transferOwnership(
        room: string | GroupRef | RallarRoomTargetInput,
        principalId: string,
        options?: RallarRoomGovernanceOptions
    ): Promise<GroupSnapshot>;
    /** Merges `patch` into the room's current metadata; a key whose patch value is `null` is removed. */
    updateMetadata(
        room: string | GroupRef,
        patch: ApiJsonObject,
        options?: RallarScopedOperationOptions
    ): Promise<GroupSnapshot>;
    waitForPresence(
        room: string | GroupRef,
        options?: RallarRoomPresenceWaitOptions
    ): Promise<RallarRoomPresenceWaitResult>;
    current(): GroupSnapshot | undefined;
    /** Explicit selection survives missing presence; it is not proof of membership or permission. */
    selected(): GroupRef | undefined;
    onChange(listener: RallarStateListener<RallarRoomState>, options?: RallarOnChangeOptions): RallarUnsubscribe;
    onEvent(listener: RallarStateEventListener<GroupEvent>, options?: RallarRoomEventOptions): RallarUnsubscribe;
    /** Hears how each restore of this page's presence ends, for every room the page entered. */
    onPresenceRestore(listener: (event: RallarRoomPresenceRestoreEvent) => void): RallarUnsubscribe;
}

interface CreateRoomEntryOperationsInput {
    readonly newGroupId: () => string;
    readonly presence: RoomPresenceDependencies;
    readonly rooms: CreateBrowserRallarRoomsInput;
    readonly createSession: (roomRef: GroupRef) => RallarRoomSession;
    readonly createFormation: (roomRef: GroupRef) => RallarRoomFormation;
    readonly resolveRoomRef: (room: string | GroupRef, scope?: StateScope) => GroupRef | undefined;
    readonly onCacheChange: (listener: () => void | Promise<void>) => RallarUnsubscribe;
}

export function createBrowserRallarRooms(
    input: CreateBrowserRallarRoomsInput
): BrowserRallarRooms {
    const resolveRoomRef = (
        room: string | GroupRef,
        scope?: StateScope
    ): GroupRef | undefined =>
        input.stateStore.resolveRoomRef(
            typeof room === 'string'
                ? toGroupRefFromScope(room, input.resolveOperationScope(scope)) ?? room
                : room
        );
    const onCacheChange = (
        listener: () => void | Promise<void>
    ): RallarUnsubscribe => input.stateStore.onCacheChange(listener);
    const refresh = async (
        refreshInput?: StateScope | RallarScopedOperationOptions
    ): Promise<RallarRoomState> => await refreshRooms(input, refreshInput);
    const formationDependencies: RoomFormationServiceDependencies = {
        stateStore: input.stateStore,
        slots: input.roomLayoutSlots,
        refreshRoom: async (roomRef, options) => await refreshRoom(input, roomRef, options),
        connect: input.connect,
        requireSession: input.requireSession,
        resolveOperationOptions: input.resolveOperationOptions,
        resolveOperationScope: input.resolveOperationScope,
        runAuthAwareOperation: input.runAuthAwareOperation,
        acceptSnapshots: input.acceptSnapshots
    };
    const createFormation = (roomRef: GroupRef): RallarRoomFormation =>
        createRoomFormation({ roomRef, dependencies: formationDependencies });
    const createSession = (roomRef: GroupRef): RallarRoomSession =>
        createRoomSession({
            roomRef,
            stateStore: input.stateStore,
            messages: input.messages,
            realtime: input.realtime,
            leaveRoom: (leaveInput) =>
                input.changeRoom(toLeftGroupIds(leaveInput), () => leaveRoom({ ...input, input: leaveInput })),
            refreshRoom: async (roomRef, options) => await refreshRoom(input, roomRef, options),
            createFormation,
            readPrincipalId: () => input.readSession()?.clientId
        });

    return {
        ...createRoomTimeOperations(input),
        ...createRoomDirectorOperations(input),
        ...createRoomCheckpointOperations(input),
        ...createRoomReadOperations(input, refresh),
        ...createRoomEntryOperations({
            rooms: input,
            newGroupId: () => crypto.randomUUID(),
            presence: { newPresenceGenerationId: () => crypto.randomUUID() },
            createSession,
            createFormation,
            resolveRoomRef,
            onCacheChange
        }),
        ...createRoomMembershipOperations(input),
        ...createRoomUpdateOperations(input)
    };
}

function createRoomReadOperations(
    input: CreateBrowserRallarRoomsInput,
    refresh: (
        input?: StateScope | RallarScopedOperationOptions
    ) => Promise<RallarRoomState>
): Pick<
    BrowserRallarRooms,
    | 'watchAccess'
    | 'state'
    | 'list'
    | 'refresh'
    | 'directory'
    | 'listEvents'
    | 'listEventPage'
    | 'replayEvents'
    | 'current'
    | 'selected'
    | 'onChange'
    | 'onEvent'
    | 'onPresenceRestore'
> {
    return {
        watchAccess: (room, listener, options) => watchRoomAccess(input, room, listener, options?.signal),
        state: () => input.stateStore.state(),
        list: () => input.stateStore.state().rooms,
        refresh,
        directory: async (request, options) => await readRoomDirectory(input, request, options),
        listEvents: async (eventInput) => await input.roomEvents.list(eventInput),
        listEventPage: async (eventInput) => await input.roomEvents.listPage(eventInput),
        replayEvents: async (eventInput, listener) => await input.roomEvents.replay(eventInput, listener),
        current: () => input.stateStore.state().currentRoom,
        selected: () => {
            const room = input.stateStore.selectedRoom();
            return room ? { ...room } : undefined;
        },
        onChange: (
            listener: RallarStateListener<RallarRoomState>,
            options: RallarOnChangeOptions = {}
        ) => input.stateStore.onChange(listener, options),
        onEvent: (listener, options = {}) => input.roomEvents.onEvent(listener, options),
        onPresenceRestore: (listener) => input.onPresenceRestore(listener)
    };
}

function createRoomEntryOperations(
    input: CreateRoomEntryOperationsInput
): Pick<
    BrowserRallarRooms,
    | 'create'
    | 'createAndSwitch'
    | 'join'
    | 'watch'
    | 'quickJoin'
    | 'activateMove'
    | 'enter'
    | 'session'
    | 'formation'
    | 'leave'
    | 'waitForPresence'
> {
    const { rooms } = input;
    const join: BrowserRallarRooms['join'] = async (room, options = {}) =>
        await rooms.changeRoom(
            toJoinedGroupIds(room, options),
            () => joinRoom({ ...rooms, ...input.presence, room, options, createRoomSession: input.createSession })
        );
    return {
        create: (room) =>
            rooms.changeRoom([], () => createAndJoinRoom({ ...rooms, newGroupId: input.newGroupId, room })),
        createAndSwitch: (room) =>
            rooms.changeRoom([], () =>
                createAndSwitchRoom({
                    ...rooms,
                    newGroupId: input.newGroupId,
                    room,
                    leaveRoomToEnd
                })),
        join,
        watch: (room, options = {}) => join(room, { ...options, participation: 'spectator' }),
        activateMove: async (move, options = {}) =>
            await rooms.changeRoom(
                [move.source.groupId, move.destination.groupId],
                () => activateGroupMove({ ...rooms, ...input.presence, move, options })
            ),
        quickJoin: (options = {}) =>
            rooms.changeRoom([], () => quickJoinRoom({ ...rooms, ...input.presence, options })),
        enter: async (room, options = {}) =>
            await rooms.changeRoom(
                toJoinedGroupIds(room, options),
                () => enterRoom({ ...rooms, ...input.presence, room, options, createRoomSession: input.createSession })
            ),
        session: (room) =>
            input.createSession(
                resolveRoomSessionRef(input.rooms, room, input.resolveRoomRef)
            ),
        formation: (room) =>
            input.createFormation(
                resolveRoomSessionRef(input.rooms, room, input.resolveRoomRef)
            ),
        leave: (leaveInput) =>
            rooms.changeRoom(toLeftGroupIds(leaveInput), () => leaveRoom({ ...rooms, input: leaveInput })),
        waitForPresence: async (room, options = {}) =>
            await waitForRoomPresence({
                room,
                options,
                stateStore: input.rooms.stateStore,
                resolveOperationOptions: input.rooms.resolveOperationOptions,
                resolveRoomRef: input.resolveRoomRef,
                onCacheChange: input.onCacheChange
            })
    };
}

function createRoomMembershipOperations(
    input: CreateBrowserRallarRoomsInput
): Pick<
    BrowserRallarRooms,
    | 'invite'
    | 'acceptInvite'
    | 'revokeInvite'
    | 'rotateJoinCode'
    | 'removeMember'
    | 'banMember'
    | 'unbanMember'
    | 'setMemberRole'
    | 'grantTopic'
    | 'revokeTopic'
    | 'transferOwnership'
> {
    return {
        invite: async (room, principalId, options = {}) =>
            await createRoomInvite({ ...input, room, principalId, options }),
        acceptInvite: async (room, options = {}) =>
            await input.changeRoom(toJoinedGroupIds(room, {}), async () => {
                return await acceptRoomInvite({
                    ...input,
                    room,
                    options,
                    acceptSnapshots: async (accepted) => {
                        accepted.groups.forEach((snapshot) => input.stateStore.enterRoom(snapshot.group));
                        await input.acceptSnapshots(accepted);
                    }
                });
            }),
        revokeInvite: async (room, principalId, options = {}) =>
            await revokeRoomInvite({ ...input, room, principalId, options }),
        rotateJoinCode: async (room, options = {}) => await rotateRoomJoinCode({ ...input, room, options }),
        removeMember: async (room, principalId, options = {}) =>
            await removeRoomMember({ ...input, room, principalId, options }),
        banMember: async (room, principalId, options = {}) =>
            await banRoomMember({ ...input, room, principalId, options }),
        unbanMember: async (room, principalId, options = {}) =>
            await unbanRoomMember({ ...input, room, principalId, options }),
        setMemberRole: async (memberRoleInput) =>
            await setRoomMemberRole({
                ...input,
                room: memberRoleInput.room,
                principalId: memberRoleInput.principalId,
                role: memberRoleInput.role,
                options: memberRoleInput.options ?? {}
            }),
        grantTopic: async (member, topicId, permissions) =>
            await grantRoomTopic({ ...input, ...member, topicId, permissions }),
        revokeTopic: async (member, topicId, permissions) =>
            await revokeRoomTopic({ ...input, ...member, topicId, permissions }),
        transferOwnership: async (room, principalId, options = {}) =>
            await transferRoomOwnership({ ...input, room, principalId, options })
    };
}

function createRoomUpdateOperations(
    input: CreateBrowserRallarRoomsInput
): Pick<BrowserRallarRooms, 'update' | 'archive' | 'delete' | 'updateMetadata'> {
    return {
        update: async (updateInput) => await updateRoom({ ...input, input: updateInput }),
        archive: async (room, options = {}) => await archiveRoom({ ...input, room, options }),
        delete: async (room, options = {}) => await deleteRoom({ ...input, room, options }),
        updateMetadata: async (room, patch, options = {}) =>
            await updateRoomMetadata({ ...input, room, patch, options })
    };
}

async function refreshRooms(
    input: CreateBrowserRallarRoomsInput,
    refreshInput?: StateScope | RallarScopedOperationOptions
): Promise<RallarRoomState> {
    return await input.runAuthAwareOperation(() => refreshAuthenticatedRooms(input, refreshInput));
}

async function refreshAuthenticatedRooms(
    input: CreateBrowserRallarRoomsInput,
    refreshInput: StateScope | RallarScopedOperationOptions | undefined
): Promise<RallarRoomState> {
    const options = toRallarScopedOperationOptions(refreshInput);
    const operationOptions = input.resolveOperationOptions(options);
    const context = await input.connect(operationOptions);
    const scope = input.resolveOperationScope(options.scope);
    const { clients, groups } = await refreshStateSnapshots(
        scope,
        toRallarWorkflowPolicies(operationOptions),
        context.session
    );
    await input.acceptSnapshots({ context, clients, groups, scope });
    return input.stateStore.state();
}

async function readRoomDirectory(
    input: CreateBrowserRallarRoomsInput,
    request: GroupDirectoryRequest = {},
    options: RallarScopedOperationOptions = {}
): Promise<GroupDirectoryPage> {
    return await input.runAuthAwareOperation(() => readAuthenticatedRoomDirectory(input, request, options));
}

async function readAuthenticatedRoomDirectory(
    input: CreateBrowserRallarRoomsInput,
    request: GroupDirectoryRequest,
    options: RallarScopedOperationOptions
): Promise<GroupDirectoryPage> {
    const operationOptions = input.resolveOperationOptions(options);
    await input.connect(operationOptions);
    const scope = input.resolveOperationScope(options.scope);
    const flow = CommandsOrchestrator.withPolicies<'directory', GroupDirectoryPage>(
        toRallarWorkflowPolicies(operationOptions)
    );
    const results = await flow
        .sequential(flow.commandStep('directory', (signal) => listStateGroupDirectory(scope, request, { signal })))
        .run();
    return requireStateWorkflowResult(results, 'directory');
}

async function refreshRoom(
    input: CreateBrowserRallarRoomsInput,
    roomRef: GroupRef,
    refreshInput: RallarScopedOperationOptions = {}
): Promise<GroupTopologyReadThroughOutcome | undefined> {
    return await input.runAuthAwareOperation(() => refreshAuthenticatedRoom(input, roomRef, refreshInput));
}

async function refreshAuthenticatedRoom(
    input: CreateBrowserRallarRoomsInput,
    roomRef: GroupRef,
    refreshInput: RallarScopedOperationOptions
): Promise<GroupTopologyReadThroughOutcome | undefined> {
    const scope = toStateScope(roomRef);
    const operationOptions = input.resolveOperationOptions({
        ...refreshInput,
        scope
    });
    const context = await input.connect(operationOptions);
    const observed = findGroupStateSnapshotByRef(roomRef);
    const lastHeld = findLastGroupStateSnapshotByRef(roomRef);
    const fence = captureRoomSession(input.requireSession, operationOptions.signal);
    const session = fence.session;
    const assertCurrent = () => fence.assertCurrent(context);
    assertCurrent();
    try {
        const response = await new Command<StateGroupSnapshotRead>(
            (signal) =>
                readStateGroupSnapshot(roomRef.groupId, scope, {
                    signal,
                    authSession: session
                }),
            toRallarCommandOptions(operationOptions)
        ).run();
        assertCurrent();
        await acceptRefreshedRoom(
            input,
            { context, clients: [], groups: [response.snapshot], scope, assertCurrent },
            observed
        );
        const [readThrough] = await hydrateGroupTopologyOverlays({
            groupSnapshots: [response.snapshot],
            sessionId: context.session.sessionId,
            webRtcGroupManager: context.middleware.webRtcGroupManager,
            scope,
            apiRequest: {
                ...toRallarCommandOptions(operationOptions),
                authSession: context.session
            }
        });
        return readThrough?.outcome;
    }
    catch (error) {
        if (readRoomMembershipRevocation(error) !== undefined) {
            assertCurrent();
            if (await clearDeniedRoomIfUnchanged(input.stateStore, roomRef, observed)) {
                await input.acceptSnapshots({ context, clients: [], groups: [], scope, assertCurrent });
            }
        }
        if (error instanceof ApiHttpError && error.status === 404 && lastHeld) {
            assertCurrent();
            await removeMissingRoomSnapshot(roomRef, lastHeld);
        }
        throw error;
    }
}

interface RefreshedRoomAcceptance extends RallarStateSnapshotAcceptanceInput {
    readonly scope: StateScope;
    readonly assertCurrent: () => void;
}

async function acceptRefreshedRoom(
    input: CreateBrowserRallarRoomsInput,
    acceptance: RefreshedRoomAcceptance,
    observed: GroupSnapshot | undefined
): Promise<void> {
    const acquired = acceptance.groups[0];
    if (observed) {
        refreshGroupStateSnapshotIfUnchanged(observed, acquired);
    }
    await input.acceptSnapshots(acceptance);
    acceptance.assertCurrent();
    if (observed) {
        acceptAuthoritativeGroupLeaseAdvance({
            expected: observed,
            acquired,
            scope: acceptance.scope,
            assertCanMutate: acceptance.assertCurrent
        });
        await waitForGroupStateSnapshotChangesIdle();
        acceptance.assertCurrent();
    }
}

function toJoinedGroupIds(
    room: string | GroupRef | RallarJoinRoomInput,
    options: RallarJoinRoomOptions
): readonly string[] {
    const target = toJoinRoomTarget(room, options);
    return [target.roomId, target.roomRef?.groupId].flatMap((groupId) => groupId ?? []);
}

function toLeftGroupIds(room: string | RallarLeaveRoomOptions | undefined): readonly string[] {
    return (typeof room === 'string' ? [room] : [room?.roomId, room?.roomRef?.groupId]).flatMap((groupId) =>
        groupId ?? []
    );
}

function resolveRoomSessionRef(
    input: CreateBrowserRallarRoomsInput,
    room: string | GroupRef | undefined,
    resolveRoomRef: (
        room: string | GroupRef,
        scope?: StateScope
    ) => GroupRef | undefined
): GroupRef {
    const target = room ??
        input.resolveDefaultRoomRef() ??
        input.stateStore.resolveCurrentRoomRef() ??
        input.resolveDefaultRoom();
    const roomRef = target === undefined ? undefined : resolveRoomRef(target);
    if (!roomRef) {
        throwRallarValidationIssue(
            '$.roomRef',
            'missing-room-ref',
            'Cannot create room session: no scoped room reference.'
        );
    }
    return roomRef;
}

function toRallarScopedOperationOptions(
    input?: StateScope | RallarScopedOperationOptions
): RallarScopedOperationOptions {
    if (!input) {
        return {};
    }
    return isStateScope(input) ? { scope: input } : input;
}

function isStateScope(
    input: StateScope | RallarScopedOperationOptions
): input is StateScope {
    return (
        typeof input === 'object' &&
        input !== null &&
        !Array.isArray(input) &&
        'applicationId' in input &&
        typeof input.applicationId === 'string'
    );
}
