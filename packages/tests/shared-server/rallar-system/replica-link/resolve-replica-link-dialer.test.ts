import { describe, expect, it } from 'vitest';

import { resolveReplicaLinkDialer } from '@shared-server/rallar-system/replica-link/resolve-replica-link-dialer.ts';

const LOWER = '00000000-0000-4000-8000-00000000000a';
const HIGHER = '00000000-0000-4000-8000-00000000000b';

describe('which end of a replica link dials', () => {
    it('names the same end from both ends of the pair', () => {
        expect(resolveReplicaLinkDialer(LOWER, HIGHER)).toBe(LOWER);
        expect(resolveReplicaLinkDialer(HIGHER, LOWER)).toBe(LOWER);
    });
});
