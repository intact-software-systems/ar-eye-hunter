import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';

import { EDGE_TRIAL_CONFIRMATION_TYPE_ID, EDGE_TRIAL_DATA_TYPE_ID } from '../edge-trial-contract.ts';
import { toConfirmationBundles, toConfirmationsOfFrame } from './confirmation-bundle.ts';

/** As a relay of the bundling trial waits (`AL_INBOUND_RTC_ACK_MARK_MS`): until the next mark of the clock. */
const MARK_MS = 25;
const CONFIRMATION = `"typeId":"${EDGE_TRIAL_CONFIRMATION_TYPE_ID}"`;
const DATA = `"typeId":"${EDGE_TRIAL_DATA_TYPE_ID}"`;

export interface JoinRelayedConfirmationsInput {
    /** The prototype of the page's data channels. */
    readonly channels: RTCDataChannel;
    readonly readSelfSessionId: () => string;
    readonly nowMs: () => number;
    /**
     * Counts what a channel holds here as unsent, so that the product's own check of a full channel sees it and refuses the
     * next frame itself, by its own limit. Without it the held frames are sent whatever the channel holds.
     */
    readonly countsHeld: boolean;
    readonly schedule: (delayMs: number, run: () => void) => void;
}

/**
 * Lets a relay hold the confirmations for one neighbour until the next mark and send them in one frame, its own among
 * them, and takes such frames apart where they arrive. A leaf's own does not wait: nobody answers behind it. It stands
 * between Rallar and the data channel, so both ends of the ledger and each signature are as without it. What it holds
 * when a link closes or the page goes is lost, and the sender's resend asks for it again.
 */
export function joinRelayedConfirmations(input: JoinRelayedConfirmationsInput): void {
    joinSent(input);
    splitReceived(input.channels);
}

function joinSent({ channels, readSelfSessionId, nowMs, countsHeld, schedule }: JoinRelayedConfirmationsInput): void {
    const heldByChannel = new Map<RTCDataChannel, string[]>();
    if (countsHeld) {
        countHeldAsUnsent(channels, heldByChannel);
    }
    /** Whose messages the page passed on since it last confirmed to them. */
    const relayedSenderIds = new Set<string>();
    const { send } = channels;
    const sendHeld = (channel: RTCDataChannel): void => {
        const held = heldByChannel.get(channel)!;
        heldByChannel.delete(channel);
        if (channel.readyState === 'open') {
            toConfirmationBundles(held).forEach((frame) => Reflect.apply(send, channel, [frame]));
        }
    };
    /** Whether the frame is to go at once; notes on the way whose message the page passes on. */
    const goesNow = (frame: string): boolean => {
        const isData = frame.includes(DATA);
        if (!isData && !frame.includes(CONFIRMATION)) {
            return true;
        }
        const message: ALMessage = JSON.parse(frame);
        const isOwn = message.id.senderId === readSelfSessionId();
        if (isData) {
            if (!isOwn) {
                relayedSenderIds.add(message.id.senderId);
            }
            return true;
        }
        const answered = (message.targets && resolveALFrozenMulticastAudience(message.targets)?.recipientPeerIds) ?? [];
        return isOwn && answered.filter((senderId) => relayedSenderIds.delete(senderId)).length === 0;
    };
    channels.send = function (this: RTCDataChannel, frame: string | ArrayBuffer) {
        const isConfirmation = typeof frame === 'string' && frame.includes(CONFIRMATION);
        const isDue = typeof frame !== 'string' || goesNow(frame);
        const held = isConfirmation ? heldByChannel.get(this) : undefined;
        if (this.readyState !== 'open' || (isDue && held === undefined)) {
            Reflect.apply(send, this, [frame]);
        }
        else if (held !== undefined) {
            held.push(frame as string);
        }
        else {
            heldByChannel.set(this, [frame as string]);
            schedule((MARK_MS - nowMs() % MARK_MS) % MARK_MS, () => sendHeld(this));
        }
    } as RTCDataChannel['send'];
}

function countHeldAsUnsent(
    channels: RTCDataChannel,
    heldByChannel: ReadonlyMap<RTCDataChannel, readonly string[]>
): void {
    const native = Object.getOwnPropertyDescriptor(channels, 'bufferedAmount')?.get;
    Object.defineProperty(channels, 'bufferedAmount', {
        configurable: true,
        get(this: RTCDataChannel) {
            // The bench's channel has it one class further up.
            const unsent: number = native?.call(this) ??
                Reflect.get(Object.getPrototypeOf(channels), 'bufferedAmount', this);
            return (heldByChannel.get(this) ?? []).reduce((bytes, frame) => bytes + frame.length, unsent);
        }
    });
}

/** Rallar listens by the channel's `onmessage`, so each message of a frame is told there by itself. */
function splitReceived(channels: RTCDataChannel): void {
    const listenerByChannel = new WeakMap<RTCDataChannel, RTCDataChannel['onmessage']>();
    const native = Object.getOwnPropertyDescriptor(channels, 'onmessage');
    Object.defineProperty(channels, 'onmessage', {
        configurable: true,
        get(this: RTCDataChannel) {
            return listenerByChannel.get(this) ?? null;
        },
        set(this: RTCDataChannel, listener: RTCDataChannel['onmessage']) {
            const splitting = listener && ((event: MessageEvent) => {
                const frames = typeof event.data === 'string' ? toConfirmationsOfFrame(event.data) : [event.data];
                frames.forEach((data) =>
                    Reflect.apply(listener, this, [frames.length === 1 ? event : new MessageEvent('message', { data })])
                );
            });
            listenerByChannel.set(this, splitting);
            native?.set?.call(this, splitting);
        }
    });
}
