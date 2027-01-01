import { LatestRepository } from '../../cache/LatestRepository.ts';
import type { ALDeliveryAdmissionVerdict, ALDeliverySettlement } from '../delivery/al-delivery-lifecycle.ts';

/** Far more than one page has on its way at once. */
const MAX_FRAMES = 1_024;

interface UnderwayFrame {
    /** Unknown until the carrier has admitted the frame, which it can do after the first copy went. */
    readonly attempts: number | undefined;
    readonly endedAttempts: number;
}

/**
 * The page's own confirmations between the moment they are made and the moment the carrier has tried each copy once. One
 * may still wait for its signature or for the join. A second try takes a timer, which a page that goes may not have.
 */
export class EdgeConfirmationsUnderway {
    private readonly frames = new LatestRepository<string, UnderwayFrame>({ maxEntries: MAX_FRAMES });
    private ended: PromiseWithResolvers<void> | undefined;

    start(frameId: string): void {
        this.frames.set(frameId, { attempts: undefined, endedAttempts: 0 });
    }

    acceptVerdict(frameId: string, verdict: ALDeliveryAdmissionVerdict): void {
        // A pending one is admitted later, which a settlement says.
        if (verdict.kind !== 'pending') {
            this.update(frameId, { attempts: verdict.kind === 'admitted' ? verdict.queuedAttempts : 0 });
        }
    }

    acceptSettlement(settlement: ALDeliverySettlement): void {
        switch (settlement.kind) {
            case 'admission':
                this.acceptVerdict(settlement.msgId, settlement.verdict);
                return;
            case 'attempt-settled': {
                const frame = this.frames.read(settlement.msgId);
                if (frame !== undefined) {
                    this.update(settlement.msgId, { endedAttempts: frame.endedAttempts + 1 });
                }
                return;
            }
            case 'expired':
                this.update(settlement.msgId, { attempts: 0 });
        }
    }

    /** Undefined when none is on its way, else settles once none is. */
    waitForEnd(): Promise<void> | undefined {
        if (this.frames.size() === 0) {
            return undefined;
        }
        this.ended ??= Promise.withResolvers<void>();
        return this.ended.promise;
    }

    private update(frameId: string, change: Partial<UnderwayFrame>): void {
        const known = this.frames.read(frameId);
        if (known === undefined) {
            return;
        }
        const frame = { ...known, ...change };
        if (frame.attempts === undefined || frame.endedAttempts < frame.attempts) {
            this.frames.set(frameId, frame);
            return;
        }
        this.frames.delete(frameId);
        if (this.frames.size() === 0) {
            this.ended?.resolve();
            this.ended = undefined;
        }
    }
}
