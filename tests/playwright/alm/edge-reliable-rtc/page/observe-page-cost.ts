import type {
    EdgeTrialConfirmationSent,
    EdgeTrialFrameCount,
    EdgeTrialWebSocketCounts
} from '../edge-trial-contract.ts';
import { EdgeWebSocketTally } from './edge-web-socket-tally.ts';
import { toConfirmationsSent } from './to-confirmations-sent.ts';

const LOSABLE_TYPE = /^(edge\.trial|al\.control\.ack)\./;
const TYPE_ID = /"typeId":"([^"]+)"/;

export interface ObservedPageCost {
    readonly sentFrames: Record<string, EdgeTrialFrameCount>;
    readonly webSocket: EdgeTrialWebSocketCounts;
    lossShare: number;
    recordsConfirmations: boolean;
    readonly confirmationsSent: EdgeTrialConfirmationSent[];
    lostFrames: number;
    signatures: number;
    verifications: number;
}

/** Counts what the page puts on its data channels, both ways of its WebSocket, and each signature it makes or checks. Installed before Rallar loads. */
export function observePageCost(): ObservedPageCost {
    const cost: ObservedPageCost = {
        sentFrames: {},
        webSocket: observeWebSocket(),
        lossShare: 0,
        recordsConfirmations: false,
        confirmationsSent: [],
        lostFrames: 0,
        signatures: 0,
        verifications: 0
    };
    const send = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, text: string | ArrayBuffer) {
        const typeId = typeof text === 'string' ? TYPE_ID.exec(text)?.[1] ?? 'other' : 'binary';
        const count = cost.sentFrames[typeId] ??= { frames: 0, bytes: 0 };
        count.frames += 1;
        count.bytes += typeof text === 'string' ? text.length : 0;
        if (cost.recordsConfirmations && typeof text === 'string') {
            cost.confirmationsSent.push(...toConfirmationsSent(text, typeId, Date.now()));
        }
        if (LOSABLE_TYPE.test(typeId) && Math.random() < cost.lossShare) {
            cost.lostFrames += 1;
            return;
        }
        Reflect.apply(send, this, [text]);
    } as RTCDataChannel['send'];
    const { sign, verify } = SubtleCrypto.prototype;
    SubtleCrypto.prototype.sign = function (this: SubtleCrypto, ...input: Parameters<SubtleCrypto['sign']>) {
        cost.signatures += 1;
        return sign.apply(this, input);
    };
    SubtleCrypto.prototype.verify = function (this: SubtleCrypto, ...input: Parameters<SubtleCrypto['verify']>) {
        cost.verifications += 1;
        return verify.apply(this, input);
    };
    return cost;
}

function observeWebSocket(): EdgeTrialWebSocketCounts {
    const tally = new EdgeWebSocketTally();
    globalThis.WebSocket = class extends WebSocket {
        constructor(...input: ConstructorParameters<typeof WebSocket>) {
            super(...input);
            this.addEventListener('message', ({ data }) => tally.countReceived(data));
        }

        override send(text: string): void {
            tally.countSent(text);
            super.send(text);
        }
    };
    return tally.counts;
}
