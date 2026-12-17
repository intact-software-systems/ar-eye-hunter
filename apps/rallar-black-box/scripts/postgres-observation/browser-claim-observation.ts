import type { BrowserClaimEvent } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/rtc-signaling/receiver/browser-claim-event.ts';
import { decodeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import type { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { toKeyAsString, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

interface PendingDispatch {
    readonly queued: BrowserClaimEvent;
    readonly eligibility: Set<'claimable' | 'deferred'>;
    readonly workNowMs: () => number;
    readonly queue: InMemoryQueueBox;
    expiryObserved: boolean;
}

export class BrowserClaimObservation {
    private readonly events: BrowserClaimEvent[] = [];
    private readonly pending = new Map<string, PendingDispatch>();
    private active = false;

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
                const queued: BrowserClaimEvent = {
                    stage: 'queued',
                    effectId: effect.effectId,
                    expiresAtMs: effect.expireAtTimestamp,
                    atEpochMs: workNowMs()
                };
                this.events.push(queued);
                this.pending.set(key, { queue, queued, eligibility: new Set(), workNowMs, expiryObserved: false });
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
            this.events.push({ ...pending.queued, atEpochMs, stage });
        });
    }

    recordExpiry(queue: InMemoryQueueBox, key: string): void {
        const pending = this.pending.get(key);
        if (pending?.queue === queue) {
            pending.expiryObserved = true;
        }
    }

    recordEligibility(entry: ResourceEntry, stage: 'claimable' | 'deferred' | 'not-due'): void {
        if (stage === 'not-due' || entry.status !== 'NEW') {
            return;
        }
        const pending = this.pending.get(toKeyAsString(entry.key));
        if (pending && !pending.eligibility.has(stage)) {
            pending.eligibility.add(stage);
            this.events.push({ ...pending.queued, stage, atEpochMs: pending.workNowMs() });
        }
    }

    snapshot(): readonly BrowserClaimEvent[] {
        if (!this.active) {
            throw new Error('No volatile inbound queue observed');
        }
        const events = [...this.events];
        for (const [key, { queue, queued, workNowMs }] of this.pending) {
            if (queue.peek(key)?.status === 'NEW') {
                events.push({ ...queued, stage: 'pending-at-teardown', atEpochMs: workNowMs() });
            }
        }
        return events;
    }
}

export const browserClaims = new BrowserClaimObservation();

Object.defineProperty(globalThis, '__readBrowserClaims', { value: () => browserClaims.snapshot() });
