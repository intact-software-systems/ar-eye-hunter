import { describe, expect, it } from 'vitest';

import {
    toALInboundSupersedenceLatestKey,
    toALInboundSupersedenceReplacementKey
} from '@shared/alm/inbound/admission/al-inbound-delivery-mutations.ts';

// Ruled 2026-12-02, "At the store row key (Recommended)" and "Key it by sender (Recommended)": the inbound latest-wins
// and replacement rows are keyed by the message's sender beside the application's key, which the plan keeps as named.
describe('the inbound admission store\'s supersedence row keys', () => {
    it('keys the latest-wins row by namespace, sender and the application\'s key', () => {
        expect(toALInboundSupersedenceLatestKey('ns', 'session-1', 'pose:session-1')).toBe('ns:supersedence:latest:session-1:pose:session-1');
        expect(toALInboundSupersedenceLatestKey('ns', 'session-2', 'pose:session-1')).toBe('ns:supersedence:latest:session-2:pose:session-1');
    });

    it('keys the replacement row by namespace, sender and message id', () => {
        expect(toALInboundSupersedenceReplacementKey('ns', 'session-1', 'a-1')).toBe('ns:supersedence:replacement:session-1:a-1');
        expect(toALInboundSupersedenceReplacementKey('ns', 'session-2', 'a-1')).toBe('ns:supersedence:replacement:session-2:a-1');
    });
});
