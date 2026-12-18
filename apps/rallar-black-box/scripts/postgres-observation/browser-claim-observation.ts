import type { BrowserClaimEvent } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/browser-claim-event.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALInboundLocalDeliveryEffectId } from '@shared/alm/inbound/al-inbound-effect-intent.ts';
import { decodeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { toKeyAsString, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { decodeRtcSignalingEnvelope } from '@shared/webrtc/decode-rtc-signaling-message.ts';
import { RetryReplay } from './retry-replay.ts';

declare global {
    interface Window {
        __answerDelay(effectId: string): Promise<number | null>;
        __answerHeld(effectId: string, heldMs: number): Promise<void>;
    }
}

interface PendingDispatch {
    readonly queued: Pick<BrowserClaimEvent, 'atEpochMs' | 'effectId' | 'expiresAtMs'>;
    readonly typeId: string;
    readonly seen: Set<BrowserClaimEvent['stage']>;
    readonly selector: { pages: number; newPages: number; visits: number; };
    readonly workNowMs: () => number;
    readonly queue: InMemoryQueueBox;
    expiryObserved: boolean;
}

export class BrowserClaimObservation {
    readonly retry = typeof window !== 'undefined' && window.__retryMode
        ? new RetryReplay(window.__retryMode)
        : undefined;
    private readonly events: BrowserClaimEvent[] = [];
    private readonly pending = new Map<string, PendingDispatch>();
    private active = false;
    private target?: { effectId: string; requestedMs: number; };
    private armedNamespace?: string;
    private readonly holds = new Map<string, Promise<void>>();

    beforeAdmission(msg: ALMessage): Promise<void> | undefined {
        if (
            msg.payload.typeId === AppTopics.rtcSignaling &&
            decodeRtcSignalingEnvelope(msg).right?.signalType === 'Answer'
        ) {
            return this.prepare(toALInboundLocalDeliveryEffectId(msg));
        }
    }

    async prepare(effectId: string): Promise<void> {
        const requestedMs = await window.__answerDelay(effectId);
        if (requestedMs !== null) {
            this.target = { effectId, requestedMs };
        }
    }

    // Delay only after the selected effect was committed, before the selector samples its clock.
    beforePage(namespace: string, lane: string): Promise<void> | undefined {
        if (lane !== 'volatile') {
            return;
        }
        // A commit can start a head read while the rotation's dropped read is still waiting.
        const active = this.holds.get(namespace);
        if (active || this.armedNamespace !== namespace || !this.target) {
            return active;
        }
        const { effectId, requestedMs } = this.target;
        this.target = undefined;
        this.armedNamespace = undefined;
        for (const pending of this.pending.values()) {
            if (pending.queued.effectId === effectId) {
                this.recordFirst(pending, 'selector-delay');
                const hold = holdSelector(effectId, requestedMs).finally(() => {
                    this.holds.delete(namespace);
                });
                this.holds.set(namespace, hold);
                return hold;
            }
        }
    }

    // The queue publishes after the admission commit. Only the first reservation matters here.
    observe(queue: InMemoryQueueBox, namespace: string, workNowMs: () => number): void {
        this.active = true;
        queue.onChangeDo((key) => {
            const entry = queue.peek(key);
            if (entry?.status === 'NEW') {
                const effect = decodeALInboundWorkEntry(entry, namespace);
                if (effect.payload.kind !== 'dispatch-local' || effect.carrier !== 'ws') {
                    return;
                }
                const queued = {
                    effectId: effect.effectId,
                    expiresAtMs: effect.expireAtTimestamp,
                    atEpochMs: workNowMs()
                };
                this.events.push({ ...queued, stage: 'queued' });
                if (this.target?.effectId === queued.effectId) {
                    this.armedNamespace = namespace;
                }
                this.pending.set(key, {
                    queue,
                    queued,
                    typeId: entry.typeId,
                    seen: new Set(),
                    workNowMs,
                    expiryObserved: false,
                    selector: { pages: 0, newPages: 0, visits: 0 }
                });
                return;
            }
            const pending = this.pending.get(key);
            if (pending?.queue !== queue) {
                return;
            }
            this.pending.delete(key);
            const atEpochMs = workNowMs();
            const stage = entry?.status === 'RESERVED'
                ? 'claimed'
                : !entry && pending.expiryObserved
                ? 'expired-unclaimed'
                : 'removed-unclaimed';
            this.events.push({ ...pending.queued, atEpochMs, stage, selector: pending.selector });
        });
    }

    recordExpiry(queue: InMemoryQueueBox, key: string): void {
        const pending = this.pending.get(key);
        if (pending?.queue === queue) {
            pending.expiryObserved = true;
        }
    }

    recordPage(queue: InMemoryQueueBox, workTypes: ReadonlySet<string>, status: string): void {
        for (const pending of this.pending.values()) {
            if (pending.queue !== queue || !workTypes.has(pending.typeId)) {
                continue;
            }
            pending.selector.pages++;
            this.recordFirst(pending, 'page-start');
            if (status === 'NEW') {
                pending.selector.newPages++;
                this.recordFirst(pending, 'new-page-start');
            }
        }
    }

    recordRow(entry: ResourceEntry, stage: 'row-visit' | 'expired-skip' | 'claimable' | 'deferred' | 'not-due'): void {
        if (entry.status !== 'NEW') {
            return;
        }
        const pending = this.pending.get(toKeyAsString(entry.key));
        if (pending) {
            if (stage === 'row-visit') {
                pending.selector.visits++;
            }
            this.recordFirst(pending, stage);
        }
    }

    private recordFirst(
        pending: PendingDispatch,
        stage:
            | 'selector-delay'
            | 'page-start'
            | 'new-page-start'
            | 'row-visit'
            | 'expired-skip'
            | 'claimable'
            | 'deferred'
            | 'not-due'
    ): void {
        if (!pending.seen.has(stage)) {
            pending.seen.add(stage);
            this.events.push({ ...pending.queued, stage, atEpochMs: pending.workNowMs() });
        }
    }

    snapshot(): readonly BrowserClaimEvent[] {
        if (!this.active) {
            throw new Error('No volatile inbound queue observed');
        }
        const events = [...this.events];
        for (const [key, { queue, queued, workNowMs, selector }] of this.pending) {
            if (queue.peek(key)?.status === 'NEW') {
                events.push({ ...queued, stage: 'pending-at-teardown', atEpochMs: workNowMs(), selector });
            }
        }
        return events;
    }
}

export const browserClaims = new BrowserClaimObservation();

if (browserClaims.retry) {
    Object.defineProperty(globalThis, '__readRetryReplay', { value: () => browserClaims.retry?.snapshot() });
}

async function holdSelector(effectId: string, requestedMs: number): Promise<void> {
    const start = performance.now();
    if (requestedMs) {
        await new Promise((resolve) => setTimeout(resolve, requestedMs));
    }
    await window.__answerHeld(effectId, requestedMs ? performance.now() - start : 0);
}

Object.defineProperty(globalThis, '__readBrowserClaims', { value: () => browserClaims.snapshot() });
