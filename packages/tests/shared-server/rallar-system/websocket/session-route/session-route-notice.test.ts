import { describe, expect, it } from 'vitest';

import {
    decodeSessionRouteNotice,
    encodeSessionRouteNotice
} from '@shared-server/rallar-system/websocket/session-route/session-route-notice.ts';

const CLAIM = {
    kind: 'session-route-claim',
    sessionId: 'session-1',
    generationVersion: 8,
    isOpen: true,
    awaitedHolderIds: ['p1', 'p2']
} as const;
const RELEASE = {
    kind: 'session-route-release',
    sessionId: 'session-1',
    holderId: 'p1',
    belowGenerationVersion: 8
} as const;

describe('session route notices', () => {
    it.each([CLAIM, RELEASE])('carries a $kind over JSON unchanged', (notice) => {
        const encoded = encodeSessionRouteNotice(notice, 'c').right;

        expect(encoded).toEqual({ ...notice, version: 1, channel: 'c' });
        expect(decodeSessionRouteNotice(JSON.parse(JSON.stringify(encoded)), 'c')).toEqual(encoded);
    });

    it.each([
        ['another channel', { channel: 'other' }],
        ['another version', { version: 2 }],
        ['another kind', { kind: 'live-ws' }],
        ['an extra field', { extra: true }],
        ['an empty session', { sessionId: '' }],
        ['a session that is no string', { sessionId: 1 }]
    ])('refuses %s', (_label, change) => {
        for (const notice of [CLAIM, RELEASE]) {
            expect(decodeSessionRouteNotice({ ...notice, version: 1, channel: 'c', ...change }, 'c')).toBeUndefined();
        }
    });

    it('carries whether the claiming connection is open, and refuses a claim that does not say', () => {
        const { isOpen: _isOpen, ...unstated } = CLAIM;
        const wire = { version: 1, channel: 'c' };

        expect(decodeSessionRouteNotice({ ...CLAIM, ...wire, isOpen: false }, 'c')).toMatchObject({ isOpen: false });
        expect(decodeSessionRouteNotice({ ...unstated, ...wire }, 'c')).toBeUndefined();
        expect(decodeSessionRouteNotice({ ...CLAIM, ...wire, isOpen: 'true' }, 'c')).toBeUndefined();
    });

    it.each([
        ['no list', 'p1'],
        ['an empty holder', ['p1', '']],
        ['a repeated holder', ['p1', 'p1']]
    ])('refuses a claim whose awaited holders are %s', (_label, awaitedHolderIds) => {
        expect(decodeSessionRouteNotice({ ...CLAIM, version: 1, channel: 'c', awaitedHolderIds }, 'c')).toBeUndefined();
    });

    it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '8', null])('refuses %s as a generation version', (version) => {
        const wire = { version: 1, channel: 'c' };

        expect(decodeSessionRouteNotice({ ...CLAIM, ...wire, generationVersion: version }, 'c')).toBeUndefined();
        expect(decodeSessionRouteNotice({ ...RELEASE, ...wire, belowGenerationVersion: version }, 'c')).toBeUndefined();
    });

    it('refuses the fields of the other kind, a missing field and what is no record', () => {
        const { holderId: _holderId, ...withoutHolder } = RELEASE;

        expect(decodeSessionRouteNotice({ ...CLAIM, version: 1, channel: 'c', kind: RELEASE.kind }, 'c')).toBeUndefined();
        expect(decodeSessionRouteNotice({ ...withoutHolder, version: 1, channel: 'c' }, 'c')).toBeUndefined();
        expect(decodeSessionRouteNotice({ ...RELEASE, version: 1, channel: 'c', holderId: '' }, 'c')).toBeUndefined();
        expect([undefined, null, [], 'claim', new Date()].map((value) => decodeSessionRouteNotice(value, 'c')))
            .toEqual([undefined, undefined, undefined, undefined, undefined]);
    });

    it('fits a notice below the 8000 bytes of a PostgreSQL NOTIFY, counted in UTF-8, both ways', () => {
        const room = 7_999 - JSON.stringify({ ...CLAIM, sessionId: '', version: 1, channel: 'c' }).length;
        const largest = { ...CLAIM, sessionId: 'x'.repeat(room) };
        const oversize = { ...CLAIM, sessionId: `${'x'.repeat(room - 1)}é` };

        expect(decodeSessionRouteNotice(encodeSessionRouteNotice(largest, 'c').right, 'c')).toBeDefined();
        expect(encodeSessionRouteNotice(oversize, 'c').left).toEqual({ code: 'oversize', bytes: 8_000 });
        expect(decodeSessionRouteNotice({ ...oversize, version: 1, channel: 'c' }, 'c')).toBeUndefined();
    });
});
