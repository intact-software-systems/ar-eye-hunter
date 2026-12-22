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
        /** When the application asked for the send, which its `maxAgeMs` counts from. */
        readonly requestedAtMs: number;
        submit(channel: QRtcDataChannel, options: RtcDataChannelSendOptions): RtcDataChannelSendResult;
    }
}

/** Owns realtime peer selection, RTC lane opening, and JSON/binary sends. */
export class BrowserRealtimeSendRuntime {
    private readonly input: BrowserRealtimeSendRuntime.Input;
    /** The newest send of each peer, lane and key whose lane has not opened yet. */
    private readonly openingSends = new Map<string, AbortController>();

    constructor(input: BrowserRealtimeSendRuntime.Input) {
        this.input = input;
    }

    async sendJson<T>(
        input: RallarRealtimeJsonSendInput<T>
    ): Promise<readonly RallarRealtimeSendResult[]> {
        return await this.sendToPeers(input, (channel, options) => channel.sendJson(input.data, options));
    }

    async sendBinary(
        input: RallarRealtimeBinarySendInput
    ): Promise<readonly RallarRealtimeSendResult[]> {
        return await this.sendToPeers(input, (channel, options) => channel.sendBinary(input.data, options));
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

    private async sendToPeers(
        sendOptions: RallarRealtimeSendOptions,
        submit: BrowserRealtimeSendRuntime.PeerSend['submit']
    ): Promise<readonly RallarRealtimeSendResult[]> {
        const requestedAtMs = (sendOptions.now ?? Date.now)();
        const room = this.resolveRoom(sendOptions);
        const context = await this.input.connect();
        const laneId = this.input.resolveLaneId(sendOptions.laneId);
        const target = this.resolveTarget(sendOptions, room);
        return await Promise.all(
            target.peerIds.map(async (peerId) => ({
                peerId,
                laneId,
                result: await this.sendToPeer({ context, peerId, laneId, target, sendOptions, requestedAtMs, submit })
            }))
        );
    }

    private async sendToPeer(send: BrowserRealtimeSendRuntime.PeerSend): Promise<RtcDataChannelSendResult> {
        const { key, maxAgeMs, now } = send.sendOptions;
        const laneOpen = await this.waitForLaneOpen(send);
        if (!this.isCurrentTarget(send.target, send.peerId)) {
            return toUnsentResult('closed', 'Room realtime target is no longer authorized');
        }
        if (laneOpen.status === 'aborted') {
            return toUnsentResult('dropped', 'Replaced by a newer value of its key before the lane opened', key);
        }
        if (laneOpen.status !== 'open' || !laneOpen.channel) {
            return toUnsentResult('closed', 'Realtime lane not connected');
        }
        if (maxAgeMs !== undefined && (now ?? Date.now)() - send.requestedAtMs > maxAgeMs) {
            return toUnsentResult('expired', 'Expired before the lane opened', key);
        }
        return send.submit(laneOpen.channel, { key, maxAgeMs, now: () => send.requestedAtMs });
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

    /** While a `replace-by-key` lane opens, a newer send ends the wait of the older one of its key as `aborted`. */
    private async waitForLaneOpen(
        send: BrowserRealtimeSendRuntime.PeerSend
    ): Promise<WebRtcConnectionService.PeerLaneOpenResult> {
        const { peerId, laneId, sendOptions } = send;
        const service = send.context.middleware.webRtcConnectionService;
        const timeoutMs = this.input.resolveOpenTimeoutMs(sendOptions.openTimeoutMs);
        const lane = service.readPeer(peerId)?.channels.get(laneId);
        if (!sendOptions.key || lane?.isOpen()) {
            return await service.ensurePeerLaneOpen(peerId, laneId, { timeoutMs });
        }
        const openingKey = JSON.stringify([peerId, laneId, sendOptions.key]);
        if (lane?.input.flowControl?.overflow === 'replace-by-key') {
            this.openingSends.get(openingKey)?.abort();
        }
        const opening = new AbortController();
        this.openingSends.set(openingKey, opening);
        try {
            return await service.ensurePeerLaneOpen(peerId, laneId, { timeoutMs, signal: opening.signal });
        }
        finally {
            if (this.openingSends.get(openingKey) === opening) {
                this.openingSends.delete(openingKey);
            }
        }
    }
}

export function isAcceptedRealtimeSendResult(
    result: RallarRealtimeSendResult
): boolean {
    return result.result.status === 'sent' || result.result.status === 'queued' ||
        result.result.status === 'replaced';
}

/** The result of a send that never reached its channel, so it holds nothing of the channel's buffer. */
function toUnsentResult(
    status: RtcDataChannelSendResult['status'],
    reason: string,
    key?: string
): RtcDataChannelSendResult {
    return { status, reason, key, bufferedAmount: 0 };
}
