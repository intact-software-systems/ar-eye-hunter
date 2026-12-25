import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isRtcRoomSnapshotRefreshReason } from '@shared/multicast/room-authority/is-rtc-room-snapshot-refresh-reason.ts';
import { resolveRtcRoomOwnDepartureDenial } from '@shared/multicast/room-authority/resolve-rtc-room-peer-denial.ts';
import { onGroupStateSnapshotChange } from '@shared/repository/group-state-snapshots-repository.ts';
import { isAcceptedRoomLayoutOverlay } from '@shared/repository/is-accepted-room-layout-overlay.ts';
import { findAcceptedOverlayById, onAcceptedOverlayChange } from '@shared/repository/overlays-repository.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import type { WebRtcRxStreamerService } from '@shared/services/web-rtc-rx-streamer-service.ts';

import { RtcRoomFrameWaits } from './rtc-room-frame-waits.ts';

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
    }
}

/**
 * Keeps a room frame this session refused as not yet in sync, and has it judged again whenever the room is whole after
 * a change, its snapshot there with the layout it names, however either arrives. The room is read once for the frame,
 * which is judged again when that read ends too.
 */
export class RtcGroupSnapshotRefresh implements WebRtcRxStreamerService.RoomAuthorityRefresh {
    readonly #refreshes = new SingleFlight<string, void>();
    readonly #controller = new AbortController();
    readonly #readFor = new WeakSet<ALMessage>();
    readonly #input: RtcGroupSnapshotRefresh.Input;
    readonly #waits: RtcRoomFrameWaits;
    readonly #unsubscribes: readonly (() => void)[];
    #changeCount = 0;

    constructor(input: RtcGroupSnapshotRefresh.Input) {
        this.#input = input;
        this.#waits = new RtcRoomFrameWaits(input.timers);
        this.#unsubscribes = [
            onAcceptedOverlayChange(({ overlayId, overlay }) => {
                // A newer snapshot removes the layout it replaced; the layout that replaces it is the change.
                if (overlay) {
                    this.#changeCount += 1;
                    this.#admitRoomAgain(overlayId);
                }
            }),
            onGroupStateSnapshotChange(({ groupRef, snapshot, previous }) => {
                // A read that finds the snapshot this session holds renews that same one.
                if (snapshot === previous) {
                    return;
                }
                this.#changeCount += 1;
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

    get changeCount(): number {
        return this.#changeCount;
    }

    async afterInboundAdmission(
        { message, acceptance, fromPeerId, changeCountBefore }: WebRtcRxStreamerService.JudgedRoomCopy
    ): Promise<boolean> {
        const targets = message.targets;
        const roomRef = readALTargetGroupRef(message);
        const awaitsRoom = acceptance?.kind === 'not-admitted' && acceptance.dropReasonCode === 'not-yet-in-sync';
        if (
            this.#controller.signal.aborted || (acceptance && !awaitsRoom) || roomRef === undefined ||
            !targets || targets.mode === 'unicast'
        ) {
            return false;
        }
        if (changeCountBefore !== this.#changeCount) {
            return true;
        }
        if (!awaitsRoom) {
            return false;
        }
        const overlayId = toScopedOverlayId(roomRef);
        const waiting = this.#waits.hold(overlayId, message, fromPeerId);
        if (waiting && !this.#readFor.has(message) && isRtcRoomSnapshotRefreshReason(acceptance.reason)) {
            this.#readFor.add(message);
            // Only a read begun for the frame's own floor counts for it.
            const floor = targets.minSnapshotVersion ?? 0;
            void this.#refreshes.run(
                `${overlayId}@${floor}`,
                async () => await this.#input.refreshGroupSnapshot(roomRef, floor, this.#controller.signal)
            )
                // The message may have been judged and refused again since its read began.
                .then(() => this.#waits.settleEach((frame) => frame.message === message, true), () => undefined);
        }
        return await waiting?.settled ?? false;
    }

    removePeer(peerId: string): void {
        this.#waits.settleEach((frame) => frame.fromPeerId === peerId, false);
    }

    dispose(): void {
        this.#controller.abort();
        this.#unsubscribes.forEach((unsubscribe) => unsubscribe());
        this.#waits.settleEach(() => true, false);
    }

    #admitRoomAgain(overlayId: string): void {
        this.#waits.settleEach((frame) => frame.overlayId === overlayId, true);
    }
}
