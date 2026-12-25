import type {
    RallarOnChangeOptions,
    RallarStateListener,
    RallarUnsubscribe
} from '@shared-web/browser/rallar-shared-contracts.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef, isSameGroupScope, toGroupRefFromScope } from '@shared/api/api-type-utils.ts';
import type { ClientCoMemberView } from '@shared/api/client-types.ts';
import { readGroupVersion } from '@shared/api/group-client-views.ts';
import { readConfiguredValue } from '@shared/cache/RepositoryManager.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';

import { toAuthSessionKey } from '../auth/to-auth-session-key.ts';
import type { StateCacheChangeListener } from '../state-cache/browser-state-cache-lifecycle.ts';
import type { RallarStateCacheReadPort } from '../state-cache/rallar-state-store.ts';
import { EnteredRooms } from './entry/entered-rooms.ts';
import { RoomAbsences } from './entry/room-absences.ts';
import type { RallarRoomState } from './rallar-room-contracts.ts';
import {
    toRallarRoomState,
    type GroupRef,
    type GroupSnapshot,
    type StateScope
} from './room-group-state-translation.ts';

/**
 * What a room send is stamped with from the sender's cached room snapshot: its version, raised to a floor the send
 * states, and its roster. Both are absent when no room snapshot is cached, except a stated floor, which stands alone.
 */
export interface RoomSendFence {
    readonly minSnapshotVersion: number | undefined;
    readonly rosterVersion: number | undefined;
}

export interface RallarRoomStateStorePort {
    state(): RallarRoomState;
    /** False means a nested publication superseded this state; stop its dependent notifications. */
    emit(state: RallarRoomState): boolean;
    onChange(
        listener: RallarStateListener<RallarRoomState>,
        options?: RallarOnChangeOptions
    ): RallarUnsubscribe;
    onCacheChange(listener: StateCacheChangeListener): RallarUnsubscribe;
    /** Tells when the page left a room it entered, which need not change a snapshot. */
    onRoomLeft(listener: () => void): RallarUnsubscribe;
    resolveCurrentRoomRef(): GroupRef | undefined;
    /** Whether the page is present in the room or on its way back to it, selected or not (D1200). */
    isInRoom(room: string | GroupRef): boolean;
    selectedRoom(): GroupRef | undefined;
    /** The room a leave that names none, or a switch, goes from: the current one, or the selected one on its way back. */
    departureRoom(): GroupRef | undefined;
    /** The rooms this page entered and has not left; a socket that reopens restores its presence in each. */
    enteredRooms(): readonly GroupRef[];
    /** Records an entry that does not select the room; `setCurrentRoom` records its own. */
    enterRoom(room: GroupRef): void;
    /**
     * The page is out of the room: it left, only its presence did, or the server no longer lists it. True when it was the
     * selected one: another room, or none, may be current now without a snapshot change.
     */
    departRoom(room: GroupRef): boolean;
    departEveryRoom(): boolean;
    /**
     * The server refused the page the room or its presence there, or no longer lists it as a member. The room is not
     * current again before the page enters or returns to it, or a snapshot lists a later presence. True when it was the
     * selected one.
     */
    refuseReturn(room: GroupRef): boolean;
    /**
     * The page asks to leave the room, which can end its presence and still keep it a member. The room is then current
     * only for as long as the snapshot lists that presence. It stays entered until the leave succeeds or
     * `departKeptRoom` ends it, so the page still returns to it on its next socket.
     */
    withdrawPresence(room: GroupRef): RoomAbsences.Absence | undefined;
    /** Whether the server's answer shows the withdrawn presence ended, and the page has not entered the room again. */
    isPresenceEnded(withdrawn: RoomAbsences.Absence, answer: GroupSnapshot): boolean;
    /**
     * The server ended the page's presence and refused to end the membership. The page is out of the room as after a
     * leave that succeeds. True when it was in that room, or on its way back to it.
     */
    departKeptRoom(room: GroupRef, clearCurrent: boolean): boolean;
    /** Drops what is recorded of a refused or withdrawn presence once a snapshot lists a later one. */
    forgetEndedAbsences(): void;
    readGroupSnapshots(): GroupSnapshot[];
    findGroupSnapshot(room: string | GroupRef | undefined): GroupSnapshot | undefined;
    /** Whether the cache ever held the room; an expired snapshot reads as absent but stays observed. */
    wasGroupSnapshotObserved(room: string | GroupRef | undefined): boolean;
    resolveRoomSendFence(room: string | GroupRef | undefined, explicitMinSnapshotVersion?: number): RoomSendFence;
    setCurrentRoom(snapshot: GroupSnapshot): void;
    /** Makes a restored room current again when it is still the selected one and its connection's end cleared it. */
    resumeSelection(restored: GroupSnapshot): void;
    clearCurrentRoomIfMatches(room: string | GroupRef, clearCurrent: boolean): void;
    toRoomId(room: string | GroupRef | undefined): string | undefined;
    resolveRoomRef(room: string | GroupRef | undefined): GroupRef | undefined;
    resolveGroupRefFromRoomId(roomId: string, scope?: StateScope): GroupRef | undefined;
}

export interface RallarRoomStateRuntimePort {
    currentRoomRef(): GroupRef | undefined;
    setCurrentRoom(snapshot: GroupSnapshot): void;
    clearCurrentRoomIfMatches(room: string | GroupRef, clearCurrent: boolean): void;
    readDefaultScope(): StateScope | undefined;
    resolveOperationScope(scope?: StateScope): StateScope | undefined;
}

export namespace RoomStateStore {
    export interface Input {
        readonly runtime: RallarRoomStateRuntimePort;
        readonly readSession: () => AuthSession | undefined;
        readonly stateCache: RallarStateCacheReadPort;
    }
}

/** Owns room projection and live subscriptions for one browser facade. */
export class RoomStateStore implements RallarRoomStateStorePort {
    private readonly notifications = new SynchronousNotifications<RallarRoomState>((error) => {
        console.error('Error notifying Rallar room state listener', error);
    });
    private readonly input: RoomStateStore.Input;
    private readonly entered: EnteredRooms;
    private readonly absences: RoomAbsences;
    private selection: { session: string; room: GroupRef; } | undefined;
    private clearedSelectionSession: string | undefined;
    private lastShownRoom: GroupSnapshot | undefined;

    constructor(input: RoomStateStore.Input) {
        this.input = input;
        this.entered = new EnteredRooms(input.readSession);
        this.absences = new RoomAbsences({
            readSession: input.readSession,
            findSnapshot: (room) => this.findGroupSnapshot(room)
        });
    }

    state(): RallarRoomState {
        const sessionId = this.input.readSession()?.sessionId;
        const currentRoomRef = this.resolveCurrentRoomRef();
        const currentRoom = this.findGroupSnapshot(currentRoomRef);
        return toRallarRoomState({
            groupSnapshots: this.readGroupSnapshots(),
            clientViews: this.readCurrentRoomClientViews(currentRoom),
            sessionId,
            currentRoomRef,
            currentRoom,
            keptRoom: currentRoom ? undefined : this.findKeptRoom()
        });
    }

    emit(state: RallarRoomState): boolean {
        this.lastShownRoom = state.shownRoom;
        return this.notifications.publishLatest(state);
    }

    onChange(
        listener: RallarStateListener<RallarRoomState>,
        options: RallarOnChangeOptions = {}
    ): RallarUnsubscribe {
        // Subscribing before a first connect is ordinary; the caches it would
        // read do not exist yet, and this delivery is a notification.
        const current = (options.emitCurrent ?? true)
            ? readConfiguredValue(() => this.state())
            : undefined;
        const subscription = current
            ? this.notifications.subscribeAndNotify(listener, current)
            : this.notifications.subscribe(listener);
        return () => subscription.unsubscribe();
    }

    onCacheChange(listener: StateCacheChangeListener): RallarUnsubscribe {
        return this.input.stateCache.onCacheChange(listener);
    }

    onRoomLeft(listener: () => void): RallarUnsubscribe {
        return this.entered.onLeave(listener);
    }

    wasGroupSnapshotObserved(room: string | GroupRef | undefined): boolean {
        const roomRef = typeof room === 'string' ? this.resolveGroupRefFromRoomId(room) : room;
        if (!roomRef) {
            return false;
        }
        return readConfiguredValue(() => this.input.stateCache.wasGroupSnapshotObserved(roomRef)) ?? false;
    }

    resolveCurrentRoomRef(): GroupRef | undefined {
        const session = this.input.readSession();
        if (!session || this.clearedSelectionSession === toAuthSessionKey(session)) {
            return undefined;
        }

        const returningRoom = this.returningRoom();
        const currentRoomSnapshot = this.findGroupSnapshot(this.input.runtime.currentRoomRef() ?? returningRoom);
        if (
            currentRoomSnapshot &&
            this.absences.isInRoom(currentRoomSnapshot, session, returningRoom)
        ) {
            return currentRoomSnapshot.group;
        }

        if (returningRoom) {
            // The page is on its way back to the selected room: another room it is in does not take its place.
            return undefined;
        }
        return this.findFirstGroupSnapshotRefForSession(session);
    }

    isInRoom(room: string | GroupRef): boolean {
        const snapshot = this.findGroupSnapshot(room);
        const roomRef = snapshot?.group ?? this.resolveRoomRef(room);
        return this.absences.isInRoom(snapshot, this.input.readSession(), this.entered.find(roomRef));
    }

    readGroupSnapshots(): GroupSnapshot[] {
        return [...this.input.stateCache.readGroupSnapshots()].filter((snapshot) =>
            this.isInDefaultScope(snapshot.group)
        );
    }

    findGroupSnapshot(room: string | GroupRef | undefined): GroupSnapshot | undefined {
        if (!room) {
            return undefined;
        }
        // Reading before a first connect is ordinary; the snapshot cache does
        // not exist yet, and an absent snapshot is the honest answer.
        return readConfiguredValue(() => this.findCachedGroupSnapshot(room));
    }

    /**
     * The last snapshot the page knew of the selected room, once the cache holds none and while the page is still to be
     * in that room (D1363). An expired snapshot lists an ended presence for good, so a room the page was refused or
     * asked to leave is not kept.
     */
    private findKeptRoom(): GroupSnapshot | undefined {
        const returningRoom = this.returningRoom();
        const session = this.input.readSession();
        if (
            !returningRoom || this.findGroupSnapshot(returningRoom) ||
            !this.absences.isInRoom(undefined, session, returningRoom)
        ) {
            return undefined;
        }
        const lastKnown = this.findLastKnownSnapshot(returningRoom);
        return this.absences.isInRoom(lastKnown, session, returningRoom) ? lastKnown : undefined;
    }

    /**
     * The cache keeps an expired snapshot until it is removed. A new connection starts with an empty cache, which never
     * held the room: until it does, the room is as the page last reported it.
     */
    private findLastKnownSnapshot(room: GroupRef): GroupSnapshot | undefined {
        if (this.wasGroupSnapshotObserved(room)) {
            return this.input.stateCache.findLastGroupSnapshotByRef(room);
        }
        const shown = this.lastShownRoom;
        return shown && isSameGroupRef(shown.group, room) ? shown : undefined;
    }

    private findCachedGroupSnapshot(room: string | GroupRef): GroupSnapshot | undefined {
        if (typeof room !== 'string') {
            return this.input.stateCache.findGroupSnapshotByRef(room);
        }

        const scopedRef = this.resolveGroupRefFromRoomId(room);
        const scopedSnapshot = scopedRef
            ? this.input.stateCache.findGroupSnapshotByRef(scopedRef)
            : undefined;
        if (scopedSnapshot) {
            return scopedSnapshot;
        }

        return this.readGroupSnapshots()
            .filter((snapshot) => snapshot.group.groupId === room)
            .sort((left, right) => readGroupVersion(right) - readGroupVersion(left))
            .at(0);
    }

    resolveRoomSendFence(room: string | GroupRef | undefined, explicitMinSnapshotVersion?: number): RoomSendFence {
        const cached = this.findGroupSnapshot(room);
        const cachedVersion = cached ? readGroupVersion(cached) : undefined;
        return {
            minSnapshotVersion: cachedVersion === undefined || explicitMinSnapshotVersion === undefined
                ? cachedVersion ?? explicitMinSnapshotVersion
                : Math.max(explicitMinSnapshotVersion, cachedVersion),
            rosterVersion: cached?.group.rosterVersion
        };
    }

    /** Raw explicit selection survives a socket outage; membership alone never selects a room. */
    selectedRoom(): GroupRef | undefined {
        const session = this.input.readSession();
        if (!session || this.selection?.session !== toAuthSessionKey(session) || this.clearedSelectionSession) {
            return undefined;
        }
        const current = this.input.runtime.currentRoomRef();
        // A connection that ended has no current room; the selection stands while the page is to return to it.
        if (!current) {
            return this.entered.find(this.selection.room);
        }
        return isSameGroupRef(current, this.selection.room) ? this.selection.room : undefined;
    }

    departureRoom(): GroupRef | undefined {
        return this.resolveCurrentRoomRef() ?? this.returningRoom();
    }

    /** The selected room while the page is still to be in it; one that ended or removed the page is not returned to. */
    private returningRoom(): GroupRef | undefined {
        const selected = this.selectedRoom();
        return selected && this.entered.find(selected);
    }

    enteredRooms(): readonly GroupRef[] {
        return this.entered.list();
    }

    enterRoom(room: GroupRef): void {
        this.absences.clear(room);
        this.entered.enter(room);
    }

    departRoom(room: GroupRef): boolean {
        return this.entered.leave(room) && this.isSelection(room);
    }

    departEveryRoom(): boolean {
        return this.entered.leaveAll().some((room) => this.isSelection(room));
    }

    refuseReturn(room: GroupRef): boolean {
        this.absences.refuse(room);
        return this.isSelection(room);
    }

    withdrawPresence(room: GroupRef): RoomAbsences.Absence | undefined {
        return this.absences.withdraw(room);
    }

    isPresenceEnded(withdrawn: RoomAbsences.Absence, answer: GroupSnapshot): boolean {
        return this.absences.isEnded(withdrawn, answer);
    }

    departKeptRoom(room: GroupRef, clearCurrent: boolean): boolean {
        const before = this.departureRoom();
        this.clearSelectionIfMatches(room, clearCurrent);
        // The answer has the revision of the held snapshot, which so still lists the ended presence. Whoever hears that
        // the room is left must find it so.
        this.absences.refuse(room);
        this.entered.leave(room);
        return this.departureRoom() !== before;
    }

    forgetEndedAbsences(): void {
        this.absences.forgetEnded();
    }

    private isSelection(room: GroupRef): boolean {
        return this.selection !== undefined && isSameGroupRef(this.selection.room, room);
    }

    setCurrentRoom(snapshot: GroupSnapshot): void {
        const session = this.input.readSession();
        const { applicationId, workspaceId, groupId } = snapshot.group;
        this.selection = session &&
            { session: toAuthSessionKey(session), room: { applicationId, workspaceId, groupId } };
        this.clearedSelectionSession = undefined;
        this.enterRoom(snapshot.group);
        this.input.runtime.setCurrentRoom(snapshot);
    }

    resumeSelection(restored: GroupSnapshot): void {
        this.absences.clear(restored.group);
        const session = this.input.readSession();
        if (
            session && this.selection?.session === toAuthSessionKey(session) && !this.clearedSelectionSession &&
            !this.input.runtime.currentRoomRef() && isSameGroupRef(this.selection.room, restored.group)
        ) {
            this.input.runtime.setCurrentRoom(restored);
        }
    }

    clearCurrentRoomIfMatches(room: string | GroupRef, clearCurrent: boolean): void {
        const departed = this.resolveRoomRef(room);
        this.clearSelectionIfMatches(room, clearCurrent);
        if (departed) {
            this.absences.clear(departed);
            this.entered.leave(departed);
        }
    }

    private clearSelectionIfMatches(room: string | GroupRef, clearCurrent: boolean): void {
        const selected = this.departureRoom() ?? this.input.runtime.currentRoomRef();
        const session = this.input.readSession();
        const matches = selected &&
            (typeof room === 'string' ? room === selected.groupId : isSameGroupRef(room, selected));
        if (clearCurrent && matches && session) {
            this.clearedSelectionSession = toAuthSessionKey(session);
        }
        this.input.runtime.clearCurrentRoomIfMatches(room, clearCurrent);
    }

    toRoomId(room: string | GroupRef | undefined): string | undefined {
        return typeof room === 'string' ? room : room?.groupId;
    }

    resolveRoomRef(room: string | GroupRef | undefined): GroupRef | undefined {
        if (!room) {
            return undefined;
        }
        if (typeof room !== 'string') {
            return room;
        }
        return this.resolveGroupRefFromRoomId(room) ?? this.findGroupSnapshot(room)?.group;
    }

    resolveGroupRefFromRoomId(roomId: string, scope?: StateScope): GroupRef | undefined {
        return toGroupRefFromScope(roomId, this.input.runtime.resolveOperationScope(scope));
    }

    private readCurrentRoomClientViews(currentRoom: GroupSnapshot | undefined): ClientCoMemberView[] {
        if (!currentRoom) {
            return [];
        }
        return currentRoom.members.flatMap((member) => {
            const view = this.input.stateCache.findClientView(member.principalId);
            return view && this.isInDefaultScope(view) ? [view] : [];
        });
    }

    private findFirstGroupSnapshotRefForSession(session: AuthSession): GroupRef | undefined {
        const fromRepository = this.findGroupSnapshot(
            this.input.stateCache.findFirstGroupRefForSession(session.sessionId)
        );
        if (
            fromRepository && this.isInDefaultScope(fromRepository.group) &&
            this.absences.isPresent(fromRepository, session)
        ) {
            return fromRepository.group;
        }
        return this.readGroupSnapshots().find((snapshot) => this.absences.isPresent(snapshot, session))?.group;
    }

    private isInDefaultScope(value: StateScope): boolean {
        const scope = this.input.runtime.readDefaultScope();
        return !scope || isSameGroupScope(value, scope);
    }
}
