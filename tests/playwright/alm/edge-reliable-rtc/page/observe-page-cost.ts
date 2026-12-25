import type { EdgeTrialFrameCount } from '../edge-trial-contract.ts';

const LOSABLE_TYPE = /^(edge\.trial|al\.control\.ack)\./;
const TYPE_ID = /"typeId":"([^"]+)"/;

export interface ObservedPageCost {
    readonly sentFrames: Record<string, EdgeTrialFrameCount>;
    lossShare: number;
    lostFrames: number;
    signatures: number;
    verifications: number;
}

/** Counts what the page puts on its data channels and each signature it makes or checks. Installed before Rallar loads. */
export function observePageCost(): ObservedPageCost {
    const cost: ObservedPageCost = { sentFrames: {}, lossShare: 0, lostFrames: 0, signatures: 0, verifications: 0 };
    const send = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: never) {
        const text = data as unknown;
        const typeId = typeof text === 'string' ? TYPE_ID.exec(text)?.[1] ?? 'other' : 'binary';
        const count = cost.sentFrames[typeId] ??= { frames: 0, bytes: 0 };
        count.frames += 1;
        count.bytes += typeof text === 'string' ? text.length : 0;
        if (LOSABLE_TYPE.test(typeId) && Math.random() < cost.lossShare) {
            cost.lostFrames += 1;
            return;
        }
        send.call(this, data);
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
