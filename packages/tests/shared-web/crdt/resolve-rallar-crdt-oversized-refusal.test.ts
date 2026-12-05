import type {
    RallarCrdtLiveSendOutcome,
    RallarCrdtTransportSendResult
} from '@shared-web/browser/crdt/browser-crdt-transport.ts';
import { resolveRallarCrdtOversizedRefusal } from '@shared-web/browser/crdt/resolve-rallar-crdt-oversized-refusal.ts';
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

describe('resolveRallarCrdtOversizedRefusal', () => {
    it('answers the refusing result when no carrier admitted the send and one refused it as oversized', () => {
        expect(resolveRallarCrdtOversizedRefusal(toOutcome([OVERSIZED]))).toBe(OVERSIZED);
    });

    it('answers the refusing result, not an earlier carrier\'s failure that states another reason', () => {
        const unsupported: RallarCrdtTransportSendResult = {
            transport: 'rtc',
            status: 'rtc-scope-unsupported',
            reason: 'RTC CRDT transport is room-scoped; use WS for app or principal documents.'
        };
        const refusedOverWs: RallarCrdtTransportSendResult = { ...OVERSIZED, transport: 'ws' };
        const outcome = toOutcome([unsupported, refusedOverWs]);

        expect(outcome.reason).toBe(unsupported.reason);
        expect(resolveRallarCrdtOversizedRefusal(outcome)).toBe(refusedOverWs);
    });

    it('answers the refusing result when a later carrier failed for a reason that can pass', () => {
        const missing: RallarCrdtTransportSendResult = { transport: 'ws', status: 'missing-transport' };

        expect(resolveRallarCrdtOversizedRefusal(toOutcome([OVERSIZED, missing]))).toBe(OVERSIZED);
    });

    it('answers nothing when a carrier admitted the send', () => {
        expect(resolveRallarCrdtOversizedRefusal(toOutcome([OVERSIZED, ADMITTED]))).toBeUndefined();
    });

    it.each<RallarCrdtTransportSendResult['failure']>([
        undefined,
        { kind: 'refused', reason: 'unsupported' },
        { kind: 'refused', reason: 'no-publish-grant' },
        { kind: 'refused', reason: 'capacity' },
        { kind: 'admission-failed' },
        { kind: 'expired' }
    ])('answers nothing when the only failure is %j', (failure) => {
        const failed: RallarCrdtTransportSendResult = { transport: 'ws', status: 'failed', reason: 'Not sent.', failure };

        expect(resolveRallarCrdtOversizedRefusal(toOutcome([failed]))).toBeUndefined();
    });

    it('answers nothing when no carrier was tried', () => {
        expect(resolveRallarCrdtOversizedRefusal(toOutcome([]))).toBeUndefined();
    });
});
