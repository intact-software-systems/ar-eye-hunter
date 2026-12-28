import { rallar } from '@shared-web/browser/rallar.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

import type { RoomIdentity } from '../connect-room.ts';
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
export class RoomLink {
    private readonly identity: RoomIdentity;
    private readonly live;
    private readonly relay;
    private readonly stop: () => void;
    private readonly latest = new Map<string, number>();
    private seq = 0;
    constructor(identity: RoomIdentity, receiver: Receiver) {
        this.identity = identity;
        const { roomRef, epoch, director, own } = identity;
        this.live = rallar.messages.room<Transmission>({
            roomRef,
            topicId: 'room.fjordfall.live',
            typeId: 'fjordfall.live.v1',
            purpose: 'live',
            access: 'members',
            publication: { cadenceMs: 40, retainNewest: 1, drain: { messages: 12, bytes: 131072 } }
        });
        this.stop = this.live.onWs((packet, message) => {
            const target = readALTargetGroupRef(message.raw);
            if (!target || !isSameGroupRef(target, roomRef) || !isTransmission(packet) || packet.epoch !== epoch) {
                return;
            }
            const sender = message.senderId;
            if (sender === own || (packet.recipient && packet.recipient !== own)) {
                return;
            }
            const { data, seq } = packet;
            if ((data.kind === 'snapshot' || data.kind === 'frame' || data.kind === 'pulse') && sender !== director) {
                return;
            }
            const key = sender + '/' + data.kind;
            if (seq <= (this.latest.get(key) ?? -1)) {
                return;
            }
            this.latest.set(key, seq);
            receiver.signal(sender, data);
        });
        this.relay = rallar.director.createRelay<Command, Verdict>({
            roomRef,
            topicId: 'room.fjordfall.commands',
            intentTypeId: 'fjordfall.input.v1',
            outputTypeId: 'fjordfall.verdict.v1',
            snapshotIntervalMs: false,
            onIntent: async (message) => {
                if (message.envelope.epoch === epoch && isCommand(message.data) && own === director) {
                    return receiver.command(message.senderId, message.data);
                }
            },
            onOutput: (message) => {
                if (message.envelope.epoch === epoch && message.senderId === director && isVerdict(message.data)) {
                    receiver.verdict(message.data);
                }
            }
        });
    }
    send(data: Signal, to?: string) {
        const resourceId = data.kind + '-' + (to ?? 'room');
        return this.live.send({ epoch: this.identity.epoch, seq: ++this.seq, recipient: to ?? '', data }, {
            strategy: 'ws',
            resourceId,
            recipientPeerIds: to ? [to] : undefined
        });
    }
    command(data: Command) {
        return this.relay.sendIntent(data);
    }
    close() {
        this.stop();
        this.relay.stop();
    }
}
