import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { ALM_CONFORMANCE_ROLES } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';

import { readAlmRoleApiBaseUrl } from '../../../tests/playwright/rallar-black-box/read-alm-role-api-base-url.ts';
import { readLiveRtcAgentApiUrls } from '../../../tests/playwright/rallar-black-box/read-live-rtc-agent-api-urls.ts';

const A = 'http://localhost:18080';
const B = 'http://localhost:18081';
const C = 'http://localhost:18082';

describe('the API process each page uses', () => {
    beforeEach(() => {
        vi.stubEnv('RALLAR_BLACK_BOX_LIVE_RTC_CLUSTER', '1');
        vi.stubEnv('VITE_RALLAR_API_BASE_URL_B', B);
        vi.stubEnv('VITE_RALLAR_API_BASE_URL_C', C);
        onTestFinished(() => void vi.unstubAllEnvs());
    });

    it('is one of its own for each agent and for the sender, the receiver and recipient-b on a cluster', () => {
        expect(readLiveRtcAgentApiUrls(A)).toEqual({ A, B, C });
        expect((['sender', 'receiver', 'recipient-b'] as const).map((role) => readAlmRoleApiBaseUrl(role, A))).toEqual([A, B, C]);
    });

    it('is the sender\'s for the page that takes over its session', () => {
        expect(readAlmRoleApiBaseUrl('successor', A)).toBe(A);
    });

    it('is the one of the run for every agent and role without a cluster', () => {
        vi.stubEnv('RALLAR_BLACK_BOX_LIVE_RTC_CLUSTER', '0');

        expect(readLiveRtcAgentApiUrls(A)).toEqual({ A, B: A, C: A });
        expect(new Set(ALM_CONFORMANCE_ROLES.map((role) => readAlmRoleApiBaseUrl(role, A)))).toEqual(new Set([A]));
    });

    it.each([['is missing', undefined], ['is another one\'s', A]])('is refused on a cluster where one %s', (_name, url) => {
        vi.stubEnv('VITE_RALLAR_API_BASE_URL_C', url);

        expect(() => readLiveRtcAgentApiUrls(A)).toThrow(/RTC cluster proof requires/);
    });
});
