import { describe, expect, it } from 'vitest';

import { computeIsNewerPlatformBuild, type PlatformBuild } from '@shared/api/api-config.ts';

const PAGE: PlatformBuild = { id: 'a'.repeat(40), committedAtEpochMs: 2_000 };

describe('which server build is newer than the page (D1116 Q1)', () => {
    it.each(
        [
            ['both builds are null', null, null, false],
            ['the page build is null', { id: 'b'.repeat(40), committedAtEpochMs: 3_000 }, null, false],
            ['the server build is null', null, PAGE, false],
            ['the server runs the same build', PAGE, PAGE, false],
            ['a different server build is committed later', { id: 'b'.repeat(40), committedAtEpochMs: 3_000 }, PAGE, true],
            ['a different server build is committed earlier', { id: 'b'.repeat(40), committedAtEpochMs: 1_000 }, PAGE, false],
            ['a different server build is committed at the same time', { id: 'b'.repeat(40), committedAtEpochMs: 2_000 }, PAGE, false]
        ] as const
    )('%s', (_label, server, page, newer) => {
        expect(computeIsNewerPlatformBuild(server, page)).toBe(newer);
    });
});
