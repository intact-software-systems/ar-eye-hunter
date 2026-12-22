import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type {
    RallarRealtimeBinarySendInput,
    RallarRealtimeJsonLane,
    RallarRealtimeJsonLaneSendOptions,
    RallarRealtimeJsonSendInput,
    RallarRealtimeListener,
    RallarRealtimeSendOptions,
    RallarRealtimeSendResult
} from '@shared-web/browser/rallar-realtime-facade.ts';
import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import type { BrowserRealtimeWaitingSends } from '@shared-web/browser/realtime/browser-realtime-waiting-sends.ts';
import type { BrowserRoomTransportTarget } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import type {
    QRtcDataChannel,
    RtcDataChannelSendOptions,
    RtcDataChannelSendResult
} from '@shared/webrtc/qrtc-data-channel.ts';

export namespace BrowserRealtimeSendRuntime {
    export interface Input {
        connect(): Promise<ApiMiddleware>;
        readSession(): AuthSession | undefined;
        readDefaultRoom(): string | GroupRef | undefined;
        readCurrentRoomRef(): GroupRef | undefined;
        resolveRoomTransportTarget(room: string | GroupRef): BrowserRoomTransportTarget;
        resolveRoomRef(room: string | GroupRef): GroupRef | undefined;
        resolveLaneId(laneId?: string): string;
        readonly waitingSends: BrowserRealtimeWaitingSends;
        resolveOpenTimeoutMs(openTimeoutMs?: number): number;
        onJson<T>(laneId: string, listener: RallarRealtimeListener<T>): RallarUnsubscribe;
    }

    export interface RoomSelection {
        readonly scoped: boolean;
        readonly roomRef: GroupRef | undefined;
    }

    export interface Target {
        readonly roomRef: GroupRef | undefined;
        readonly peerIds: readonly string[];
    }

    export interface PeerSend {
        readonly context: ApiMiddleware;
        readonly peerId: string;
        readonly laneId: string;
        readonly target: Target;
        readonly sendOptions: RallarRealtimeSendOptions;
        readonly request: BrowserRealtimeWaitingSends.Request;
        submit(channel: QRtcDataChannel, options: RtcDataChannelSendOptions): RtcDataChannelSendResult;
    }
}

/** Owns realtime peer selection, RTC lane opening, and JSON/binary sends. */
export class BrowserRealtimeSendRuntime {
    private readonly input: BrowserRealtimeSendRuntime.Input;

    constructor(input: BrowserRealtimeSendRuntime.Input) {
        this.input = input;
    }

    async sendJson<T>(
        input: RallarRealtimeJsonSendInput<T>
    ): Promise<readonly RallarRealtimeSendResult[]> {
        return await this.sendRequestedJson(this.createRequest(input), input);
    }

    /** Sends JSON for a request that may already have waited for its room. */
    async sendRequestedJson<T>(
        request: BrowserRealtimeWaitingSends.Request,
        input: RallarRealtimeJsonSendInput<T>
    ): Promise<readonly RallarRealtimeSendResult[]> {
        return await this.sendToPeers(request, input, (channel, options) => channel.sendJson(input.data, options));
    }

    async sendBinary(
        input: RallarRealtimeBinarySendInput
    ): Promise<readonly RallarRealtimeSendResult[]> {
        return await this.sendToPeers(
            this.createRequest(input),
            input,
            (channel, options) => channel.sendBinary(input.data, options)
        );
    }

    createJsonLane<T>(defaults: RallarRealtimeSendOptions): RallarRealtimeJsonLane<T> {
        const laneId = this.input.resolveLaneId(defaults.laneId);
        return {
            send: async (data, sendOptions: RallarRealtimeJsonLaneSendOptions<T> = {}) =>
                await this.sendJson<T>({
                    ...defaults,
                    ...sendOptions,
                    roomRef: sendOptions.roomId !== undefined && sendOptions.roomRef === undefined
                        ? undefined
                        : sendOptions.roomRef ?? defaults.roomRef,
                    data
                }),
            on: (listener) => this.input.onJson<T>(laneId, listener)
        };
    }

    private createRequest(sendOptions: RallarRealtimeSendOptions): BrowserRealtimeWaitingSends.Request {
        return this.input.waitingSends.createRequest((sendOptions.now ?? Date.now)());
    }

    private async sendToPeers(
        request: BrowserRealtimeWaitingSends.Request,
        sendOptions: RallarRealtimeSendOptions,
        submit: BrowserRealtimeSendRuntime.PeerSend['submit']
    ): Promise<readonly RallarRealtimeSendResult[]> {
        const room = this.resolveRoom(sendOptions);
        const context = await this.input.connect();
        const laneId = this.input.resolveLaneId(sendOptions.laneId);
        const target = this.resolveTarget(sendOptions, room);
        return await Promise.all(
            target.peerIds.map(async (peerId) => {
                const send = { context, peerId, laneId, target, sendOptions, request, submit };
                const isLaneOpen = context.middleware.webRtcConnectionService.readPeer(peerId)?.channels.get(laneId)
                    ?.isOpen();
                const result = !sendOptions.key || isLaneOpen
                    ? await this.sendToPeer(send)
                    : await this.input.waitingSends.waitDuring(
                        request,
                        [{ peerId, laneId, key: sendOptions.key }],
                        async () => await this.sendToPeer(send)
                    );
                return { peerId, laneId, result };
            })
        );
    }

    private async sendToPeer(send: BrowserRealtimeSendRuntime.PeerSend): Promise<RtcDataChannelSendResult> {
        const { peerId, laneId, request } = send;
        const { key, maxAgeMs, now, openTimeoutMs } = send.sendOptions;
        const { status, channel } = await send.context.middleware.webRtcConnectionService.ensurePeerLaneOpen(
            peerId,
            laneId,
            { timeoutMs: this.input.resolveOpenTimeoutMs(openTimeoutMs) }
        );
        if (!this.isCurrentTarget(send.target, peerId)) {
            return toUnsentResult('closed', 'Room realtime target is no longer authorized');
        }
        if (status !== 'open' || !channel) {
            return toUnsentResult('closed', 'Realtime lane not connected');
        }
        const waitingTarget = key ? { peerId, laneId, key } : undefined;
        if (
            waitingTarget && channel.input.flowControl?.overflow === 'replace-by-key' &&
            this.input.waitingSends.isReplaced(request, waitingTarget)
        ) {
            return toUnsentResult('dropped', 'Replaced by a newer value of its key before the lane opened', key);
        }
        if (maxAgeMs !== undefined && (now ?? Date.now)() - request.requestedAtMs > maxAgeMs) {
            return toUnsentResult('expired', 'Expired before the lane opened', key);
        }
        const result = send.submit(channel, { key, maxAgeMs, now: () => request.requestedAtMs });
        if (waitingTarget && isAcceptedDataChannelResult(result)) {
            this.input.waitingSends.recordSent(request, waitingTarget);
        }
        return result;
    }

    private resolveRoom(input: RallarRealtimeSendOptions): BrowserRealtimeSendRuntime.RoomSelection {
        const room = input.roomRef ?? input.roomId ?? (input.peerIds === undefined
            ? this.input.readDefaultRoom() ?? this.input.readCurrentRoomRef()
            : undefined);
        return {
            scoped: room !== undefined,
            roomRef: room === undefined ? undefined : this.input.resolveRoomRef(room)
        };
    }

    private resolveTarget(
        input: RallarRealtimeSendOptions,
        room: BrowserRealtimeSendRuntime.RoomSelection
    ): BrowserRealtimeSendRuntime.Target {
        const sessionId = this.input.readSession()?.sessionId;
        const explicitPeerIds = input.peerIds === undefined
            ? undefined
            : [...new Set(input.peerIds)].filter((peerId) => peerId !== sessionId);
        const roomRef = room.roomRef;
        if (!room.scoped) {
            return { roomRef, peerIds: explicitPeerIds ?? [] };
        }
        if (!roomRef) {
            return { roomRef, peerIds: [] };
        }
        const authority = this.input.resolveRoomTransportTarget(roomRef);
        return {
            roomRef,
            peerIds: authority.transportState === 'halted'
                ? []
                : (explicitPeerIds ?? authority.peerIds).filter((peerId) => authority.peerIds.includes(peerId))
        };
    }

    private isCurrentTarget(target: BrowserRealtimeSendRuntime.Target, peerId: string): boolean {
        if (!target.roomRef) {
            return true;
        }
        const authority = this.input.resolveRoomTransportTarget(target.roomRef);
        return authority.transportState !== 'halted' && authority.peerIds.includes(peerId);
    }
}

export function isAcceptedRealtimeSendResult(result: RallarRealtimeSendResult): boolean {
    return isAcceptedDataChannelResult(result.result);
}

function isAcceptedDataChannelResult({ status }: RtcDataChannelSendResult): boolean {
    return status === 'sent' || status === 'queued' || status === 'replaced';
}

/** The result of a send that never reached its channel, so it holds nothing of the channel's buffer. */
function toUnsentResult(
    status: RtcDataChannelSendResult['status'],
    reason: string,
    key?: string
): RtcDataChannelSendResult {
    return { status, reason, key, bufferedAmount: 0 };
}
