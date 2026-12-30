import { EDGE_TRIAL_CONFIRMATION_TYPE_ID } from '../edge-trial-contract.ts';
import { toConfirmationBundles, toConfirmationsOfFrame } from './confirmation-bundle.ts';

/** As the relays of the bundling trial wait (`AL_INBOUND_RTC_ACK_MARK_MS`): until the next mark of the clock. */
const MARK_MS = 25;
const CONFIRMATION = `"typeId":"${EDGE_TRIAL_CONFIRMATION_TYPE_ID}"`;

export interface JoinRelayedConfirmationsInput {
    /** The prototype of the page's data channels. */
    readonly channels: RTCDataChannel;
    readonly readSelfSessionId: () => string;
    readonly nowMs: () => number;
    readonly schedule: (delayMs: number, run: () => void) => void;
}

/**
 * Lets a page that passes confirmations on hold those for one neighbour until the next mark and send them in one frame,
 * and takes such frames apart where they arrive. It stands between Rallar and the data channel, so both ends of the
 * ledger and each signature are as without it. What it holds when a link closes or the page goes is lost, and the
 * sender's resend asks for it again.
 */
export function joinRelayedConfirmations(input: JoinRelayedConfirmationsInput): void {
    joinSent(input);
    splitReceived(input.channels);
}

function joinSent({ channels, readSelfSessionId, nowMs, schedule }: JoinRelayedConfirmationsInput): void {
    const heldByChannel = new Map<RTCDataChannel, string[]>();
    const { send } = channels;
    const sendHeld = (channel: RTCDataChannel): void => {
        const held = heldByChannel.get(channel)!;
        heldByChannel.delete(channel);
        if (channel.readyState === 'open') {
            toConfirmationBundles(held).forEach((frame) => Reflect.apply(send, channel, [frame]));
        }
    };
    channels.send = function (this: RTCDataChannel, frame: string | ArrayBuffer) {
        const held = heldByChannel.get(this);
        const isConfirmation = typeof frame === 'string' && frame.includes(CONFIRMATION);
        if (
            this.readyState !== 'open' || !isConfirmation || (held === undefined && isOwn(frame, readSelfSessionId()))
        ) {
            Reflect.apply(send, this, [frame]);
        }
        else if (held !== undefined) {
            held.push(frame);
        }
        else {
            heldByChannel.set(this, [frame]);
            schedule(MARK_MS - nowMs() % MARK_MS, () => sendHeld(this));
        }
    } as RTCDataChannel['send'];
}

function isOwn(frame: string, selfSessionId: string): boolean {
    return (JSON.parse(frame) as { readonly id: { readonly senderId: string; }; }).id.senderId === selfSessionId;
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
