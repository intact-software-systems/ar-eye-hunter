import type {
    RallarCrdtLiveSendOutcome,
    RallarCrdtTransportSendResult
} from '@shared-web/browser/crdt/browser-crdt-transport.ts';
import { isRallarCrdtOversizedRefusal } from '@shared-web/browser/crdt/is-rallar-crdt-oversized-refusal.ts';
import { describe, expect, it } from 'vitest';

const OVERSIZED: RallarCrdtTransportSendResult = {
    transport: 'rtc',
    status: 'failed',
    reason: 'The payload is over its topic\'s declared limit.',
    failure: { kind: 'refused', reason: 'oversized' }
};
const ADMITTED: RallarCrdtTransportSendResult = { transport: 'ws', status: 'sent' };

function toOutcome(results: readonly RallarCrdtTransportSendResult[]): RallarCrdtLiveSendOutcome {
    const sentCount = results.filter((result) => result.status === 'sent').length;
    return {
        attempted: results.map((result) => result.transport),
        results,
        sentCount,
        failedCount: results.length - sentCount,
        status: sentCount > 0 ? 'sent' : results.length > 0 ? 'failed' : 'deferred',
        reason: results.find((result) => result.reason)?.reason
    };
}

describe('isRallarCrdtOversizedRefusal', () => {
    it('is true when no carrier admitted the send and one refused it as oversized', () => {
        expect(isRallarCrdtOversizedRefusal(toOutcome([OVERSIZED]))).toBe(true);
    });

    it('is true when another carrier failed for a reason that can pass beside the oversized refusal', () => {
        const missing: RallarCrdtTransportSendResult = { transport: 'ws', status: 'missing-transport' };

        expect(isRallarCrdtOversizedRefusal(toOutcome([OVERSIZED, missing]))).toBe(true);
    });

    it('is false when a carrier admitted the send', () => {
        expect(isRallarCrdtOversizedRefusal(toOutcome([OVERSIZED, ADMITTED]))).toBe(false);
    });

    it.each<RallarCrdtTransportSendResult['failure']>([
        undefined,
        { kind: 'refused', reason: 'unsupported' },
        { kind: 'refused', reason: 'no-publish-grant' },
        { kind: 'refused', reason: 'capacity' },
        { kind: 'admission-failed' },
        { kind: 'expired' }
    ])('is false when the only failure is %j', (failure) => {
        const failed: RallarCrdtTransportSendResult = { transport: 'ws', status: 'failed', reason: 'Not sent.', failure };

        expect(isRallarCrdtOversizedRefusal(toOutcome([failed]))).toBe(false);
    });

    it('is false when nothing was sent because no carrier was tried', () => {
        expect(isRallarCrdtOversizedRefusal(toOutcome([]))).toBe(false);
    });
});
