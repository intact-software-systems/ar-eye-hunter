import { describe, expect, it } from 'vitest';

import {
    toALOutboundSupersedenceLatestKey,
    toALOutboundSupersedenceReplacementKey
} from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';

// Ruled 2026-12-02, "Scope outbound too (Recommended)": the outbound latest-wins and replacement rows are keyed by the
// message's sender, so two senders naming one key, or one message id, never share a row.
describe('the outbound admission store\'s supersedence row keys', () => {
    it('keys the latest-wins row by namespace, sender and the application\'s key', () => {
        expect(toALOutboundSupersedenceLatestKey('ns', 'peer-a', 'pose:peer-a')).toBe('ns:supersedence:latest:peer-a:pose:peer-a');
        expect(toALOutboundSupersedenceLatestKey('ns', 'peer-b', 'pose:peer-a')).toBe('ns:supersedence:latest:peer-b:pose:peer-a');
    });

    it('keys the replacement row by namespace, sender and message id', () => {
        expect(toALOutboundSupersedenceReplacementKey('ns', 'peer-a', 'a-1')).toBe('ns:supersedence:replacement:peer-a:a-1');
        expect(toALOutboundSupersedenceReplacementKey('ns', 'peer-b', 'a-1')).toBe('ns:supersedence:replacement:peer-b:a-1');
    });
});
