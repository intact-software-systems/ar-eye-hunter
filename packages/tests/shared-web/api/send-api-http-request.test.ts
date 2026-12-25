import { newApiRequestHeaders } from '@shared-web/browser/api/send-api-http-request.ts';
import { writeSession } from '@shared/api/auth.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

const OWN = createDefaultApiMiddlewareTestDouble().session;
const OTHER = { ...OWN, clientId: 'principal-2', sessionId: 'session-2', accessToken: 'token-2' };

describe('the session an API request without one authenticates as (D1135)', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('is the tab\'s own, so after another tab stores its session the request carries no bearer', () => {
        const storage = new Map<string, string>();
        vi.stubGlobal('localStorage', {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => storage.set(key, value),
            removeItem: (key: string) => storage.delete(key)
        });
        writeSession(OWN);
        const own = newApiRequestHeaders({});
        writeSession(OTHER);

        const afterOtherTab = newApiRequestHeaders({});

        expect([own.get('authorization'), afterOtherTab.get('authorization'), afterOtherTab.get('x-client-id')])
            .toEqual([`Bearer ${OWN.accessToken}`, null, null]);
    });
});
