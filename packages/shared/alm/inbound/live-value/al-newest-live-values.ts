import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALSupersedenceObservation } from '../../../al-contracts/al-runtime.ts';
import { toALMessageCreatedAtMs } from '../../../al-contracts/expiry/to-al-message-created-at-ms.ts';
import { toDefaultALSupersedenceKey } from '../../../al-contracts/normalize-al-qos-policy.ts';
import { LatestRepository } from '../../../cache/LatestRepository.ts';
import {
    computeALSupersedenceObservation,
    type ALLatestSupersedenceValue
} from '../../compute-al-supersedence-observation.ts';

/** Past it the stream heard least recently is forgotten, and a late older value of it could then be handed on. */
const MAX_STREAMS = 4_096;

/** Which value of each live stream is the newest this session took in, whichever carrier brought it. */
export class ALNewestLiveValues {
    private readonly newest = new LatestRepository<string, ALLatestSupersedenceValue>({ maxEntries: MAX_STREAMS });
    private readonly trackTtlMs: number;

    constructor(trackTtlMs: number) {
        this.trackTtlMs = trackTtlMs;
    }

    observe(msg: ALMessage, nowMs: number): ALSupersedenceObservation {
        return computeALSupersedenceObservation({
            supersedence: { key: toSupersedenceKey(msg), msgId: msg.id.msgId, ts: toALMessageCreatedAtMs(msg) },
            latest: this.newest.peek(toStreamKey(msg)),
            replacement: undefined,
            nowMs,
            trackTtlMs: this.trackTtlMs
        });
    }

    /** The newest value taken in of the stream `msg` belongs to; `undefined` for a stream that is not known. */
    getNewestMsgId(msg: ALMessage): string | undefined {
        return this.newest.peek(toStreamKey(msg))?.latestMsgId;
    }

    accept(msg: ALMessage, nowMs: number): void {
        const key = toStreamKey(msg);
        // Deleted first, so it goes to the end of the order the repository forgets streams by.
        this.newest.delete(key);
        this.newest.set(key, {
            kind: 'latest',
            latestMsgId: msg.id.msgId,
            latestTs: toALMessageCreatedAtMs(msg),
            updatedAtMs: nowMs
        });
    }
}

/** A stream is its sender's own: another sender that names the same key has a stream of its own. */
function toStreamKey(msg: ALMessage): string {
    return JSON.stringify([msg.id.senderId, toSupersedenceKey(msg)]);
}

function toSupersedenceKey(msg: ALMessage): string {
    return msg.qos?.supersedence?.opts?.supersedenceKey ?? toDefaultALSupersedenceKey(msg);
}
