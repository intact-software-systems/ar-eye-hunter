import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { isGroupSessionDraining } from '@shared/api/group-client-views.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isRtcRoomSnapshotRefreshReason } from '@shared/multicast/room-authority/is-rtc-room-snapshot-refresh-reason.ts';
import { resolveRtcRoomOwnDepartureDenial } from '@shared/multicast/room-authority/resolve-rtc-room-peer-denial.ts';
import {
    findGroupStateSnapshotByRef,
    onGroupStateSnapshotChange
} from '@shared/repository/group-state-snapshots-repository.ts';
import { isAcceptedRoomLayoutOverlay } from '@shared/repository/is-accepted-room-layout-overlay.ts';
import { findAcceptedOverlayById, onAcceptedOverlayChange } from '@shared/repository/overlays-repository.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import type { WebRtcRxStreamerService } from '@shared/services/web-rtc-rx-streamer-service.ts';

import { RtcRoomFrameWaits } from './rtc-room-frame-waits.ts';

/** How long a room is not read again after a read of it failed. */
const FAILED_READ_PAUSE_MS = 250;

export namespace RtcGroupSnapshotRefresh {
    export interface Input {
        /** Resolves after a validated scoped read and authority adoption; rejects on failure or stale session. */
        readonly refreshGroupSnapshot: (
            roomRef: GroupRef,
            minSnapshotVersion: number,
            signal: AbortSignal
        ) => Promise<void>;
        /** On the clock the frames' expiry is judged by. */
        readonly timers: Timers;
        /** Whose departure keeps a room's frames waiting: judged then, they are refused for good. */
        readonly selfPrincipalId: string;
        /** Whose drain ends the wait for a layout that is planned without it. */
        readonly selfSessionId: string;
    }
}

/**
 * Keeps a room frame this session refused as not yet in sync, and has it judged again at each accepted layout of the
 * room and at each changed snapshot that names no layout or the one the page holds, however either arrives. The room is
 * read for the frame as well, one read of a room at a time, and the frame is judged again when that read succeeds.
 */
export class RtcGroupSnapshotRefresh implements WebRtcRxStreamerService.RoomAuthorityRefresh {
    readonly #roomsBeingRead = new Set<string>();
    readonly #controller = new AbortController();
    readonly #readFor = new WeakSet<ALMessage>();
    /**
     * The frames the page showed while it lacked the layout its room names: admitted again, each is a duplicate and
     * passed on to the neighbours only that layout gives the page.
     */
    readonly #shown = new WeakSet<ALMessage>();
    readonly #input: RtcGroupSnapshotRefresh.Input;
    readonly #waits: RtcRoomFrameWaits;
    readonly #unsubscribes: readonly (() => void)[];

    constructor(input: RtcGroupSnapshotRefresh.Input) {
        this.#input = input;
        this.#waits = new RtcRoomFrameWaits(input.timers);
        this.#unsubscribes = [
            onAcceptedOverlayChange(({ overlayId, overlay }) => {
                // A room that withdraws its layout lets no frame in; a layout that arrives does.
                if (overlay) {
                    this.#admitRoomAgain(overlayId);
                }
            }),
            onGroupStateSnapshotChange(({ groupRef, snapshot, previous }) => {
                // A read that finds the snapshot this session holds renews that same one.
                if (snapshot === previous) {
                    return;
                }
                const overlayId = toScopedOverlayId(groupRef);
                // The layout the snapshot names, when the page lacks it, is a change of its own.
                if (
                    snapshot && !resolveRtcRoomOwnDepartureDenial(groupRef, snapshot, input.selfPrincipalId) &&
                    (snapshot.group.acceptedLayoutIdentity === null ||
                        isAcceptedRoomLayoutOverlay(findAcceptedOverlayById(overlayId), snapshot.group))
                ) {
                    this.#admitRoomAgain(overlayId);
                }
            })
        ];
    }

    readRoomAuthority(message: ALMessage): WebRtcRxStreamerService.RoomAuthority {
        const roomRef = readALTargetGroupRef(message);
        return {
            snapshot: roomRef && findGroupStateSnapshotByRef(roomRef),
            acceptedLayout: roomRef && findAcceptedOverlayById(toScopedOverlayId(roomRef))
        };
    }

    beforeInboundAdmission(message: ALMessage, fromPeerId: string): Promise<boolean> | undefined {
        const roomRef = readALTargetGroupRef(message);
        if (roomRef === undefined || message.targets?.mode === 'unicast') {
            return undefined;
        }
        return this.#waits.joinTurn({
            message,
            overlayId: toScopedOverlayId(roomRef),
            fromPeerId,
            awaitsRead: false,
            isShown: false
        });
    }

    async afterInboundAdmission(
        { message, acceptance, fromPeerId, authorityBefore }: WebRtcRxStreamerService.JudgedRoomCopy
    ): Promise<boolean> {
        const roomRef = readALTargetGroupRef(message);
        const awaitsRoom = acceptance?.kind === 'not-admitted' && acceptance.dropReasonCode === 'not-yet-in-sync';
        if (acceptance?.kind === 'admitted' && this.#isLayoutAwaited(authorityBefore)) {
            this.#shown.add(message);
        }
        // Read from the caches: the change itself is told to this class only after every earlier one was heard.
        const authority = this.readRoomAuthority(message);
        const awaitsLayout = this.#shown.has(message) &&
            (this.#isLayoutAwaited(authorityBefore) || this.#isLayoutAwaited(authority));
        if (
            this.#controller.signal.aborted || (acceptance && !awaitsRoom && !awaitsLayout) || roomRef === undefined ||
            message.targets?.mode === 'unicast'
        ) {
            return false;
        }
        const overlayId = toScopedOverlayId(roomRef);
        if (awaitsLayout && this.#isLayoutAwaited(authority)) {
            return await this.#waits.hold({ message, overlayId, fromPeerId, awaitsRead: false, isShown: true }) ??
                false;
        }
        if (
            authority.snapshot !== authorityBefore.snapshot ||
            authority.acceptedLayout !== authorityBefore.acceptedLayout
        ) {
            return true;
        }
        if (!awaitsRoom) {
            return false;
        }
        const awaitsRead = isRtcRoomSnapshotRefreshReason(acceptance.reason);
        const settled = this.#waits.hold({ message, overlayId, fromPeerId, awaitsRead, isShown: false });
        void this.#readRoom(roomRef, overlayId);
        return await settled ?? false;
    }

    removePeer(peerId: string): void {
        this.#waits.giveUp((frame) => frame.fromPeerId === peerId && !this.#shown.has(frame.message));
    }

    dispose(): void {
        this.#controller.abort();
        this.#unsubscribes.forEach((unsubscribe) => unsubscribe());
        this.#waits.dispose();
    }

    /** Reads the room, one read at a time, until each frame that waits for a read had one. */
    async #readRoom(roomRef: GroupRef, overlayId: string): Promise<void> {
        if (this.#roomsBeingRead.has(overlayId)) {
            return;
        }
        this.#roomsBeingRead.add(overlayId);
        for (let unread = this.#selectUnread(overlayId); unread.length > 0; unread = this.#selectUnread(overlayId)) {
            // The lowest floor first, so each frame is judged as soon as the version it needs is there.
            const floor = Math.min(...unread.map(toSnapshotFloor));
            const asking = unread.filter((message) => toSnapshotFloor(message) === floor);
            asking.forEach((message) => this.#readFor.add(message));
            try {
                await this.#input.refreshGroupSnapshot(roomRef, floor, this.#controller.signal);
                // The read serves the frames that came while it ran too, up to the version it brought.
                const version = Math.max(floor, findGroupStateSnapshotByRef(roomRef)?.group.snapshotVersion ?? 0);
                const reached = this.#selectUnread(overlayId).filter((message) => toSnapshotFloor(message) <= version);
                reached.forEach((message) => this.#readFor.add(message));
                const served = new Set([...asking, ...reached]);
                this.#waits.judgeAgain((frame) => served.has(frame.message));
            }
            catch {
                // Its frames, none of which asks less, wait on for a change of the room.
                unread.forEach((message) => this.#readFor.add(message));
                await this.#pause();
            }
        }
        this.#roomsBeingRead.delete(overlayId);
    }

    async #pause(): Promise<void> {
        const { signal } = this.#controller;
        if (signal.aborted) {
            return;
        }
        await new Promise<void>((resolve) => {
            const cancel = this.#input.timers.schedule(() => {
                signal.removeEventListener('abort', cancel);
                resolve();
            }, FAILED_READ_PAUSE_MS);
            signal.addEventListener('abort', cancel, { once: true });
        });
    }

    #selectUnread(overlayId: string): readonly ALMessage[] {
        return this.#waits.select((frame) =>
            frame.overlayId === overlayId && frame.awaitsRead && !this.#readFor.has(frame.message)
        ).map((frame) => frame.message);
    }

    /** The room names a layout the page lacks. A page that drains from the room never receives it. */
    #isLayoutAwaited({ snapshot, acceptedLayout }: WebRtcRxStreamerService.RoomAuthority): boolean {
        return !!snapshot?.group.acceptedLayoutIdentity &&
            !isAcceptedRoomLayoutOverlay(acceptedLayout, snapshot.group) &&
            !isGroupSessionDraining(snapshot, this.#input.selfSessionId);
    }

    #admitRoomAgain(overlayId: string): void {
        this.#waits.judgeAgain((frame) => frame.overlayId === overlayId);
    }
}

function toSnapshotFloor({ targets }: ALMessage): number {
    return targets && targets.mode !== 'unicast' ? targets.minSnapshotVersion ?? 0 : 0;
}
