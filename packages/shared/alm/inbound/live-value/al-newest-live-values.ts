import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALSupersedenceObservation } from '../../../al-contracts/al-runtime.ts';
import { toALMessageCreatedAtMs } from '../../../al-contracts/expiry/to-al-message-created-at-ms.ts';
import { toDefaultALSupersedenceKey } from '../../../al-contracts/normalize-al-qos-policy.ts';
import { AL_PUBLICATION_POLICY_LIMITS } from '../../../al-contracts/publication/al-publication-policy.ts';
import { LatestRepository } from '../../../cache/LatestRepository.ts';
import {
    computeALSupersedenceObservation,
    type ALLatestSupersedenceValue
} from '../../compute-al-supersedence-observation.ts';

/** Past it the stream heard least recently is forgotten, and a late older value of it could then be handed on. */
const MAX_STREAMS = 4_096;

interface NewestLiveValue extends ALLatestSupersedenceValue {
    /** Values of the same millisecond that it replaced, as many as a sender sends of a stream at once. */
    readonly replacedMsgIds: readonly string[];
}

/** Which value of each live stream is the newest this session took in, whichever carrier brought it. */
export class ALNewestLiveValues {
    private readonly newest = new LatestRepository<string, NewestLiveValue>({ maxEntries: MAX_STREAMS });
    private readonly trackTtlMs: number;

    constructor(trackTtlMs: number) {
        this.trackTtlMs = trackTtlMs;
    }

    /** Of two values made in the same millisecond the one that came later is the newer, and a repeat of the other is not. */
    observe(msg: ALMessage, nowMs: number): ALSupersedenceObservation {
        const latest = this.newest.peek(toLiveStreamKey(msg));
        const observation = computeALSupersedenceObservation({
            supersedence: { key: toSupersedenceKey(msg), msgId: msg.id.msgId, ts: toALMessageCreatedAtMs(msg) },
            latest,
            replacement: undefined,
            nowMs,
            trackTtlMs: this.trackTtlMs
        });
        return latest?.replacedMsgIds.includes(msg.id.msgId) ? { ...observation, status: 'superseded' } : observation;
    }

    /** The newest value taken in of the stream `msg` belongs to; `undefined` for a stream that is not known. */
    getNewestMsgId(msg: ALMessage): string | undefined {
        return this.newest.peek(toLiveStreamKey(msg))?.latestMsgId;
    }

    accept(msg: ALMessage, nowMs: number): void {
        const key = toLiveStreamKey(msg);
        const latestTs = toALMessageCreatedAtMs(msg);
        const replaced = this.newest.peek(key);
        // Deleted first, so it goes to the end of the order the repository forgets streams by.
        this.newest.delete(key);
        this.newest.set(key, {
            kind: 'latest',
            latestMsgId: msg.id.msgId,
            latestTs,
            updatedAtMs: nowMs,
            replacedMsgIds: replaced?.latestTs === latestTs
                ? [...replaced.replacedMsgIds, replaced.latestMsgId].slice(
                    -AL_PUBLICATION_POLICY_LIMITS.maxRetainNewest
                )
                : []
        });
    }
}

/** The key of a value's stream in memory. A stream is its sender's own: another sender that names the same key has one of its own. */
export function toLiveStreamKey(msg: ALMessage): string {
    return JSON.stringify([msg.id.senderId, toSupersedenceKey(msg)]);
}

function toSupersedenceKey(msg: ALMessage): string {
    return msg.qos?.supersedence?.opts?.supersedenceKey ?? toDefaultALSupersedenceKey(msg);
}
