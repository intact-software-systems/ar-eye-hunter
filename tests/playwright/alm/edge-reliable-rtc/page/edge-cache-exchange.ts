import type {
    RallarMessageHandle,
    RallarTypedMessageChannel
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { rallar } from '@shared-web/browser/rallar.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    EDGE_TRIAL_CACHE_REQUEST_TYPE_ID,
    EDGE_TRIAL_CACHED_TYPE_ID,
    type EdgeTrialCacheCounts
} from '../edge-trial-contract.ts';
import type { EdgeStreamStatement } from '../ledger/edge-receiver-streams.ts';
import {
    EdgeRelayCache,
    type EdgeCachedFrame,
    type EdgeCacheRequest,
    type EdgeRelayCachePolicy
} from '../ledger/edge-relay-cache.ts';

interface CachedFrames<TPayload> {
    readonly frames: readonly EdgeCachedFrame<TPayload>[];
}

export namespace EdgeCacheExchange {
    export interface Dependencies<TPayload> {
        readonly messages: typeof rallar.messages;
        readonly nowMs: () => number;
        readonly selfSessionId: string;
        readonly roomId: string;
        readonly readNeighbourIds: () => readonly string[];
        readonly readStatements: () => readonly EdgeStreamStatement[];
        readonly acceptFrame: (frame: EdgeCachedFrame<TPayload>, fromPeerId: string) => 'first' | 'duplicate';
        readonly observeFrame: (handle: RallarMessageHandle) => void;
        readonly reportFailure: (error: Error) => void;
        readonly counts: EdgeTrialCacheCounts;
        /** The share of frames the cache forgets at once, to show that no delivery depends on it. */
        readonly forgetShare: number;
        /** After this a request or an answer is not worth delivering: the sender's resend covers it. */
        readonly exchangeTtlMs: number;
    }
}

/**
 * Lends recent room frames to direct neighbours and borrows from them. A product cache would send each frame as it
 * first came, with its sender's signature. The page API cannot, so the trial wraps the frames in a message of the
 * lender: the traffic is that of the design, the proof is not.
 */
export class EdgeCacheExchange<TPayload extends object> {
    private readonly dependencies: EdgeCacheExchange.Dependencies<TPayload>;
    private readonly cache: EdgeRelayCache<TPayload>;
    private readonly requests: RallarTypedMessageChannel<EdgeCacheRequest>;
    private readonly answers: RallarTypedMessageChannel<CachedFrames<TPayload>>;

    constructor(dependencies: EdgeCacheExchange.Dependencies<TPayload>, policy: EdgeRelayCachePolicy) {
        this.dependencies = dependencies;
        this.cache = new EdgeRelayCache(policy);
        const channel = { purpose: 'notification', access: 'members', roomId: dependencies.roomId } as const;
        this.requests = dependencies.messages.room<EdgeCacheRequest>({
            ...channel,
            typeId: EDGE_TRIAL_CACHE_REQUEST_TYPE_ID,
            topicId: 'room.edge.cache-request'
        });
        this.answers = dependencies.messages.room<CachedFrames<TPayload>>({
            ...channel,
            typeId: EDGE_TRIAL_CACHED_TYPE_ID,
            topicId: 'room.edge.cached'
        });
    }

    start(): void {
        this.requests.onRtc((request, message) => this.answer(message.senderId, request));
        this.answers.onRtc(({ frames }, message) => this.acceptAnswer(frames, message.senderId));
    }

    keep(frame: EdgeCachedFrame<TPayload>): void {
        if (Math.random() >= this.dependencies.forgetShare) {
            this.cache.keep(frame, JSON.stringify(frame.payload).length, this.dependencies.nowMs());
            this.dependencies.counts.peakBytes = Math.max(this.dependencies.counts.peakBytes, this.cache.readBytes());
        }
    }

    ask(neighbourId: string, wants: EdgeCacheRequest['wants']): void {
        this.sendTo(neighbourId, this.requests, { statements: this.dependencies.readStatements(), wants });
    }

    /** The neighbour that passed `message` on: the one direct neighbour among the peers it visited. */
    readUpstreamPeerId(message: ALMessage): string | undefined {
        const visited = message.diagnostics?.visitedPeerIds ?? [];
        return this.dependencies.readNeighbourIds().find((peerId) => visited.includes(peerId));
    }

    private answer(requester: string, request: EdgeCacheRequest): void {
        const frames = this.cache.readFramesFor(requester, request, this.dependencies.nowMs());
        if (frames.length === 0) {
            this.dependencies.counts.misses[this.cache.resolveMissReason(request)] += 1;
            return;
        }
        this.lend(requester, frames);
    }

    /**
     * Passes first copies on, as a relay forwards any first copy, so the pages below refill too. The answer has a
     * lifetime of its own, so a frame in it may come after the deadline of its message: that is no delivery.
     */
    private acceptAnswer(frames: readonly EdgeCachedFrame<TPayload>[], fromPeerId: string): void {
        const nowMs = this.dependencies.nowMs();
        const live = frames.filter(({ expiresAtMs }) => expiresAtMs > nowMs);
        const first = live.filter((frame) => this.dependencies.acceptFrame(frame, fromPeerId) === 'first');
        this.dependencies.counts.doubleRepairs += live.length - first.length;
        for (const neighbourId of this.dependencies.readNeighbourIds()) {
            const owed = first.filter(({ audience }) => audience.includes(neighbourId));
            if (neighbourId !== fromPeerId && owed.length > 0) {
                this.lend(neighbourId, owed);
            }
        }
    }

    private lend(neighbourId: string, frames: readonly EdgeCachedFrame<TPayload>[]): void {
        this.dependencies.counts.lentFrames += frames.length;
        this.sendTo(neighbourId, this.answers, { frames });
    }

    private sendTo<T>(peerId: string, channel: RallarTypedMessageChannel<T>, payload: T): void {
        void channel.send(payload, {
            strategy: 'rtc',
            peerId,
            ack: 'none',
            reliability: 'best-effort',
            ttlMs: this.dependencies.exchangeTtlMs
        })
            .then(this.dependencies.observeFrame, (error) => this.dependencies.reportFailure(toError(error)));
    }
}
