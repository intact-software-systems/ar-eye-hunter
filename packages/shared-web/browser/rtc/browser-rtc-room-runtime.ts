import { normalizeWaitTimeoutMs } from '@shared-web/browser/connection/normalize-wait-timeout-ms.ts';
import { waitForSettledRead } from '@shared-web/browser/connection/wait-for-settled-read.ts';
import type { RallarWsStatus } from '@shared-web/browser/rallar-realtime-facade.ts';
import type {
    RallarRoomTransportStatus,
    RallarRtcRoomLaneWaitOptions,
    RallarRtcRoomLaneWaitResult,
    RallarRtcRoomTransportOptions,
    RallarRtcStatus,
    RallarRtcStatusOptions
} from '@shared-web/browser/rallar-rtc-facade.ts';
import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import type { BrowserRoomTransportTarget } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import {
    describeRtcRoomTransport,
    resolveRtcRoomTransportState,
    selectRtcRoomPeers
} from '@shared-web/browser/rtc/rtc-room-transport-status.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { DEFAULT_RTC_DATA_CHANNEL_LANE_ID } from '@shared/services/web-rtc-connection-service.ts';

export namespace BrowserRtcRoomRuntime {
    export interface Input {
        isConnected(): boolean;
        readWsStatus(): RallarWsStatus;
        readRtcStatus(options?: RallarRtcStatusOptions): RallarRtcStatus;
        subscribeRtcStatus(
            laneId: string,
            listener: () => void | Promise<void>
        ): RallarUnsubscribe;
        resolveRoomTransportTarget(
            room: string | GroupRef
        ): BrowserRoomTransportTarget;
        subscribeRoomTransportTarget(
            room: string | GroupRef,
            listener: () => void | Promise<void>
        ): RallarUnsubscribe;
        /** Whether the page is in the room, also while it returns after a dropped connection. */
        isInRoom(room: string | GroupRef): boolean;
        resolveRoomRef(room: string | GroupRef | undefined): GroupRef | undefined;
        toRoomId(room: string | GroupRef | undefined): string | undefined;
        resolveWaitTimeoutMs(timeoutMs?: number): number | undefined;
        waitForRoomLane(
            room: string | GroupRef,
            laneId: string,
            options: RallarRtcRoomLaneWaitOptions
        ): Promise<RallarRtcRoomLaneWaitResult>;
    }

    export type Readiness =
        | Readonly<{ waitStatus: 'open' | RoomWaitEnd | 'timeout' | 'aborted'; }>
        | Readonly<{ lane: RallarRtcRoomLaneWaitResult; }>;
}

/** Why a room can no longer become ready for this page: it left the room, or Rallar disconnected. */
type RoomWaitEnd = 'empty' | 'not-connected';

interface RoomWait {
    readonly room: string | GroupRef;
    readonly laneId: string;
    readEnd(): RoomWaitEnd | undefined;
}

interface RoomTransportObservation {
    readonly end: RoomWaitEnd | undefined;
    readonly target: BrowserRoomTransportTarget;
    readonly readyPeerCount: number;
    readonly status: 'current' | 'timeout' | 'aborted';
}

/** Owns room-scoped RTC transport status, opening, and readiness views. */
export class BrowserRtcRoomRuntime {
    private readonly input: BrowserRtcRoomRuntime.Input;

    public constructor(input: BrowserRtcRoomRuntime.Input) {
        this.input = input;
    }

    public status(
        room: string | GroupRef,
        options: RallarRtcRoomTransportOptions = {},
        readiness?: BrowserRtcRoomRuntime.Readiness
    ): RallarRoomTransportStatus {
        const laneId = options.laneId ?? DEFAULT_RTC_DATA_CHANNEL_LANE_ID;
        const mode = options.mode ?? 'lazy';
        const roomRef = this.input.resolveRoomRef(room);
        const roomId = this.input.toRoomId(room);
        const target = this.input.resolveRoomTransportTarget(roomRef ?? room);
        const desiredPeerIds = target.peerIds;
        const peers = selectRtcRoomPeers(
            this.input.readRtcStatus({ laneId }),
            desiredPeerIds,
            laneId
        );
        const minReadyPeers = Math.max(
            0,
            options.minReadyPeers ?? desiredPeerIds.length
        );
        const laneReadiness = readiness && 'lane' in readiness
            ? readiness.lane
            : undefined;
        const observedWaitStatus = readiness && 'waitStatus' in readiness
            ? readiness.waitStatus
            : undefined;
        const waitStatus = laneReadiness?.status ?? observedWaitStatus;
        const observedWaitFailed = observedWaitStatus === 'timeout' ||
            observedWaitStatus === 'aborted' || observedWaitStatus === 'not-connected';
        const state = resolveRtcRoomTransportState({
            mode,
            hasAcceptedLayout: !observedWaitFailed &&
                target.acceptedLayoutCoversCurrentPresence,
            transportState: target.transportState,
            desiredPeerCount: desiredPeerIds.length,
            knownPeerCount: peers.knownPeerIds.length,
            activePeerCount: peers.activePeerIds.length,
            readyPeerCount: peers.readyPeerIds.length,
            failedPeerCount: peers.failedPeerIds.length,
            minReadyPeers,
            waitStatus
        });

        return {
            roomRef,
            roomId,
            ws: this.input.readWsStatus(),
            rtc: {
                desired: mode !== 'off',
                mode,
                state,
                acceptedLayoutIdentity: target.acceptedLayoutIdentity,
                desiredPeerIds,
                ...peers,
                laneId,
                lastChangedAtEpochMs: Date.now(),
                reason: describeRtcRoomTransport(state, waitStatus)
            }
        };
    }

    public async open(
        room: string | GroupRef,
        options: RallarRtcRoomTransportOptions = {}
    ): Promise<RallarRoomTransportStatus> {
        const mode = options.mode ?? 'lazy';
        if (mode === 'off' || mode === 'lazy') {
            return this.status(room, { ...options, mode });
        }

        const laneId = options.laneId ?? DEFAULT_RTC_DATA_CHANNEL_LANE_ID;
        const pinnedRoom = this.input.resolveRoomRef(room) ?? room;
        const readiness = await this.waitForReadyRoomLane(pinnedRoom, laneId, {
            ...options,
            connect: true
        });

        return this.status(pinnedRoom, { ...options, mode, laneId }, readiness);
    }

    public async wait(
        room: string | GroupRef,
        options: RallarRtcRoomTransportOptions = {}
    ): Promise<RallarRoomTransportStatus> {
        const laneId = options.laneId ?? DEFAULT_RTC_DATA_CHANNEL_LANE_ID;
        const pinnedRoom = this.input.resolveRoomRef(room) ?? room;
        const readiness = await this.waitForReadyRoomLane(pinnedRoom, laneId, {
            ...options,
            connect: options.connect ?? true
        });

        return this.status(pinnedRoom, { ...options, laneId }, readiness);
    }

    private async waitForReadyRoomLane(
        room: string | GroupRef,
        laneId: string,
        options: RallarRtcRoomTransportOptions & Readonly<{ connect: boolean; }>
    ): Promise<BrowserRtcRoomRuntime.Readiness> {
        if (!this.input.isConnected()) {
            return { lane: await this.input.waitForRoomLane(room, laneId, options) };
        }

        const wait = this.createRoomWait(room, laneId);
        const timeoutMs = normalizeWaitTimeoutMs(
            this.input.resolveWaitTimeoutMs(options.timeoutMs)
        );
        if (options.connect === false) {
            return await this.waitForObservedRoomReadiness(wait, { ...options, timeoutMs });
        }

        const target = this.input.resolveRoomTransportTarget(room);
        if (isRoomTransportConnectTargetSettled(target, options.minReadyPeers)) {
            return await this.waitForConnectedRoomReadiness(wait, options);
        }

        const startedAtMs = Date.now();
        const observation = await this.waitForObservation(
            wait,
            { ...options, timeoutMs },
            (current) => isRoomTransportConnectTargetSettled(current.target, options.minReadyPeers)
        );
        if (observation.end !== undefined) {
            return { waitStatus: observation.end };
        }
        if (observation.status !== 'current') {
            return { waitStatus: observation.status };
        }

        return await this.waitForConnectedRoomReadiness(wait, {
            ...options,
            timeoutMs: Math.max(0, timeoutMs - (Date.now() - startedAtMs))
        });
    }

    private async waitForConnectedRoomReadiness(
        wait: RoomWait,
        options: RallarRtcRoomTransportOptions
    ): Promise<BrowserRtcRoomRuntime.Readiness> {
        const minReadyPeers = options.minReadyPeers ?? 0;
        if (minReadyPeers <= 0) {
            return { lane: await this.input.waitForRoomLane(wait.room, wait.laneId, options) };
        }
        if (options.signal?.aborted) {
            return { waitStatus: 'aborted' };
        }
        const controller = new AbortController();
        const abort = (): void => controller.abort(options.signal?.reason);
        options.signal?.addEventListener('abort', abort, { once: true });
        const waiting = { ...options, signal: controller.signal, expect: { min: minReadyPeers } };
        const readiness = this.waitForObservedRoomReadiness(wait, waiting);
        const lanes = this.input.waitForRoomLane(wait.room, wait.laneId, waiting)
            .then((lane): BrowserRtcRoomRuntime.Readiness | Promise<BrowserRtcRoomRuntime.Readiness> => {
                if (lane.status === 'aborted' || lane.status === 'timeout') {
                    return { waitStatus: lane.status };
                }
                // A peer that went away leaves the room to its other and later peers (D1306).
                return lane.readyPeerIds.length >= minReadyPeers ? { lane } : readiness;
            });
        try {
            return await Promise.race([readiness, lanes]);
        }
        finally {
            controller.abort();
            options.signal?.removeEventListener('abort', abort);
            await Promise.allSettled([readiness, lanes]);
        }
    }

    private async waitForObservedRoomReadiness(
        wait: RoomWait,
        options: RallarRtcRoomTransportOptions
    ): Promise<BrowserRtcRoomRuntime.Readiness> {
        const observation = await this.waitForObservation(
            wait,
            options,
            (current) => isRoomTransportReadinessSettled(current, options.minReadyPeers)
        );
        return { waitStatus: observation.end ?? (observation.status === 'current' ? 'open' : observation.status) };
    }

    private async waitForObservation(
        wait: RoomWait,
        options: RallarRtcRoomTransportOptions,
        isSettled: (observation: RoomTransportObservation) => boolean
    ): Promise<RoomTransportObservation> {
        const readResult = (
            status: RoomTransportObservation['status'] = 'current'
        ): RoomTransportObservation => this.readObservation(wait, status);
        return await waitForSettledRead({
            readResult,
            isSettled: (current) => current.end !== undefined || isSettled(current),
            subscribe: (listener) => this.subscribeReadiness(wait.room, wait.laneId, listener),
            signal: options.signal,
            timeoutMs: normalizeWaitTimeoutMs(this.input.resolveWaitTimeoutMs(options.timeoutMs)),
            toTimedOut: () => readResult('timeout'),
            toAborted: () => readResult('aborted')
        });
    }

    /** A wait may start before the page enters the room, so only a room it was in during the wait can be left. */
    private createRoomWait(room: string | GroupRef, laneId: string): RoomWait {
        let wasInRoom = false;
        return {
            room,
            laneId,
            readEnd: () => {
                if (!this.input.isConnected()) {
                    return 'not-connected';
                }
                const isInRoom = this.input.isInRoom(room);
                wasInRoom ||= isInRoom;
                return wasInRoom && !isInRoom ? 'empty' : undefined;
            }
        };
    }

    private readObservation(
        wait: RoomWait,
        status: RoomTransportObservation['status']
    ): RoomTransportObservation {
        const target = this.input.resolveRoomTransportTarget(wait.room);
        return {
            end: wait.readEnd(),
            target,
            readyPeerCount: selectRtcRoomPeers(
                this.input.readRtcStatus({ laneId: wait.laneId }),
                target.peerIds,
                wait.laneId
            ).readyPeerIds.length,
            status
        };
    }

    private subscribeReadiness(
        room: string | GroupRef,
        laneId: string,
        listener: () => void | Promise<void>
    ): RallarUnsubscribe {
        const unsubscribeTarget = this.input.subscribeRoomTransportTarget(room, listener);
        const unsubscribeRtc = this.input.subscribeRtcStatus(laneId, listener);
        return () => {
            unsubscribeTarget();
            unsubscribeRtc();
        };
    }
}

function isRoomTransportConnectTargetSettled(
    target: BrowserRoomTransportTarget,
    minReadyPeers: number | undefined
): boolean {
    if (target.transportState === 'halted') {
        return true;
    }
    return target.acceptedLayoutCoversCurrentPresence &&
        (minReadyPeers === undefined ||
            minReadyPeers <= 0 ||
            target.peerIds.length >= minReadyPeers);
}

function isRoomTransportReadinessSettled(
    observation: RoomTransportObservation,
    minReadyPeers: number | undefined
): boolean {
    const { target, readyPeerCount } = observation;
    if (target.transportState === 'halted') {
        return true;
    }
    if (!target.acceptedLayoutCoversCurrentPresence) {
        return false;
    }
    const desiredPeerCount = target.peerIds.length;
    if (minReadyPeers !== undefined && minReadyPeers > 0) {
        return readyPeerCount >= minReadyPeers;
    }
    return desiredPeerCount === 0 || readyPeerCount === desiredPeerCount;
}
