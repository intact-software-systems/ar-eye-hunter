import { describe, expect, it } from 'vitest';

import { toALSupersedenceLatestKey, toALSupersedenceReplacementKey } from '@shared/alm/compute-al-supersedence-observation.ts';

// Ruled 2026-12-02, "At the store row key (Recommended)", "Key it by sender (Recommended)" and "Scope outbound too
// (Recommended)": the inbound and the outbound admission stores key a latest-wins row and a replacement row by the
// message's sender beside the application's key, so two senders naming one key, or one message id, never share a row.
describe('the supersedence row keys of the admission stores', () => {
    it('keys the latest-wins row by namespace, sender and the application\'s key', () => {
        expect(toALSupersedenceLatestKey('ns', 'session-1', 'pose:session-1')).toBe('ns:supersedence:latest:session-1:pose:session-1');
        expect(toALSupersedenceLatestKey('ns', 'session-2', 'pose:session-1')).toBe('ns:supersedence:latest:session-2:pose:session-1');
    });

    it('keys the replacement row by namespace, sender and message id', () => {
        expect(toALSupersedenceReplacementKey('ns', 'session-1', 'a-1')).toBe('ns:supersedence:replacement:session-1:a-1');
        expect(toALSupersedenceReplacementKey('ns', 'session-2', 'a-1')).toBe('ns:supersedence:replacement:session-2:a-1');
    });
});
