import { sendRoomRealtimeAndWs, sendRoomRealtimeWithWsTopUp } from '@shared-web/browser/rallar-realtime.ts';
import { rallar, type RallarTypedWsSendOptions } from '@shared-web/browser/rallar.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

import { readOtherSessionIds, resolvePrincipal, type RoomIdentity } from '../connect-room.ts';
import {
    isCommand,
    isTransmission,
    isVerdict,
    type Command,
    type Signal,
    type Transmission,
    type Verdict
} from './room-protocol.ts';

interface Receiver {
    command(sender: string, command: Command): Promise<Verdict | undefined>;
    signal(sender: string, data: Signal): void;
    verdict(result: Verdict): void;
}

/** A signal older than this is stale, whichever way it goes. */
const signalLifetimeMs = 1000;
/** Well inside the 2.5 s (`sessionExpireMs`) after which a player who hears no snapshot or move gives the other up. */
const streamBothWaysMs = 1000;

/**
 * Signals go straight between the browsers and through the server at once: a link can take a signal and never deliver it,
 * and a slow server can deliver one too late. A snapshot or a move is soon replaced by the next, so both ways at once is
 * for one of them a second. The others go through the server only to those whose direct link does not take them.
 */
export class RoomLink {
    private readonly identity: RoomIdentity;
    private readonly receiver: Receiver;
    private readonly direct;
    private readonly live;
    private readonly relay;
    private readonly stops: readonly (() => void)[];
    private readonly lifetime = new AbortController();
    private readonly latest = new Map<string, number>();
    private readonly lastBothWaysAtMs = new Map<string, number>();
    private seq = 0;
    constructor(identity: RoomIdentity, receiver: Receiver) {
        this.identity = identity;
        this.receiver = receiver;
        const { roomRef, epoch, director, own } = identity;
        this.direct = rallar.realtime.room<Transmission>({ roomRef, laneId: 'realtime' });
        this.live = rallar.messages.room<Transmission>({
            roomRef,
            topicId: 'room.fjordfall.live',
            typeId: 'fjordfall.live.v1',
            purpose: 'live',
            access: 'members',
            publication: { cadenceMs: 40, retainNewest: 1, drain: { messages: 12, bytes: 131072 } }
        });
        this.stops = [
            this.direct.on(({ peerId, data }) => {
                // The server checks the sender of what goes through it. Here the page does.
                if (resolvePrincipal(roomRef, peerId)) {
                    this.receive(peerId, data);
                }
            }),
            this.live.onWs((packet, message) => {
                const target = readALTargetGroupRef(message.raw);
                if (target && isSameGroupRef(target, roomRef)) {
                    this.receive(message.senderId, packet);
                }
            })
        ];
        this.relay = rallar.director.createRelay<Command, Verdict>({
            roomRef,
            topicId: 'room.fjordfall.commands',
            intentTypeId: 'fjordfall.input.v1',
            outputTypeId: 'fjordfall.verdict.v1',
            snapshotIntervalMs: false,
            onIntent: (message) => {
                if (message.envelope.epoch === epoch && isCommand(message.data) && own === director) {
                    // Answered later: an edit waits for its updates to be saved, which this page learns by messages
                    // that the platform may hand over only once this handler is done.
                    void this.answer(message.senderId, message.data);
                }
            },
            onOutput: (message) => {
                if (message.envelope.epoch === epoch && message.senderId === director && isVerdict(message.data)) {
                    receiver.verdict(message.data);
                }
            }
        });
    }
    async send(data: Signal, to?: string): Promise<void> {
        const { roomRef, epoch } = this.identity;
        const packet = { roomRef, epoch, seq: ++this.seq, recipient: to ?? '', data };
        const resourceId = data.kind + '-' + (to ?? 'room');
        if (data.kind === 'cursor') {
            // The host decides who sees which marker, and a direct copy reaches every peer. Markers for one player and
            // for the room replace each other, so all go the same way and keep their order.
            await this.live.sendWs(packet, { resourceId, recipientPeerIds: to ? [to] : undefined });
            return;
        }
        const channels = {
            realtime: this.direct,
            messages: {
                sendWs: (payload: Transmission, options?: RallarTypedWsSendOptions<Transmission>) =>
                    this.live.sendWs(payload, { ...options, resourceId })
            }
        };
        const input = {
            payload: packet,
            recipientPeerIds: to ? [to] : readOtherSessionIds(this.identity),
            rtcKey: resourceId,
            rtcMaxAgeMs: signalLifetimeMs,
            wsTtlMs: signalLifetimeMs,
            wsReliability: 'best-effort' as const,
            signal: this.lifetime.signal
        };
        if (this.isBothWaysDue(data, resourceId)) {
            await sendRoomRealtimeAndWs(channels, input);
        }
        else {
            await sendRoomRealtimeWithWsTopUp(channels, input);
        }
    }
    private isBothWaysDue(data: Signal, resourceId: string): boolean {
        if (data.kind !== 'snapshot' && data.kind !== 'move') {
            return true;
        }
        // A player who missed the snapshot before cannot complete one that leaves out what stands still.
        if (data.kind === 'snapshot' && data.retained) {
            return false;
        }
        const nowMs = performance.now();
        if (nowMs - (this.lastBothWaysAtMs.get(resourceId) ?? -Infinity) < streamBothWaysMs) {
            return false;
        }
        this.lastBothWaysAtMs.set(resourceId, nowMs);
        return true;
    }
    /** A signal can arrive both ways, and out of order. Only what is newer than the last of its kind counts. */
    private receive(sender: string, packet: Transmission) {
        const { roomRef, epoch, director, own } = this.identity;
        if (!isTransmission(packet) || !isSameGroupRef(packet.roomRef, roomRef) || packet.epoch !== epoch) {
            return;
        }
        if (sender === own || (packet.recipient && packet.recipient !== own)) {
            return;
        }
        const { data, seq } = packet;
        if ((data.kind === 'snapshot' || data.kind === 'pulse') && sender !== director) {
            return;
        }
        const key = sender + '/' + data.kind;
        if (seq <= (this.latest.get(key) ?? -1)) {
            return;
        }
        this.latest.set(key, seq);
        this.receiver.signal(sender, data);
    }
    /** A sender without an answer sends its command again or gives up by itself. */
    private async answer(sender: string, command: Command): Promise<void> {
        try {
            const verdict = await this.receiver.command(sender, command);
            if (verdict) {
                await this.relay.sendOutput(verdict);
            }
        }
        catch {
            // The wait at the sender ends this.
        }
    }
    command(data: Command) {
        return this.relay.sendIntent(data);
    }
    close() {
        this.lifetime.abort();
        this.stops.forEach((stop) => stop());
        this.relay.stop();
    }
}
