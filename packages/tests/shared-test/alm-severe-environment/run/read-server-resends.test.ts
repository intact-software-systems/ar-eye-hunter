import type { APIResponse } from '@playwright/test';
import { expect, it } from 'vitest';

import { readServerResends } from '../../../../../tests/playwright/rallar-black-box/alm-severe-environment/read-server-resends.ts';

async function readFrom(status: number, body: object) {
    const asked: { readonly url: string; readonly headers: Readonly<Record<string, string>> | undefined; }[] = [];
    const response: Pick<APIResponse, 'ok' | 'status' | 'json' | 'dispose'> = {
        ok: () => status === 200,
        status: () => status,
        json: async () => body,
        dispose: async () => undefined
    };
    const counts = await readServerResends({
        request: {
            get: async (url, options) => {
                asked.push({ url, headers: options?.headers });
                return response as APIResponse;
            }
        },
        apiListenBaseUrl: 'http://api',
        session: { accessToken: 'token', clientId: 'bob' }
    });
    return { asked, counts };
}

it('reads the counts of the live resend from the administrator\'s realtime read, past the relays', async () => {
    const body = { groupFormation: { metrics: { wsLiveResend: { republished: 4, recipientsResent: 7, failed: 1 } } } };
    const { asked, counts } = await readFrom(200, body);

    expect(counts).toEqual({ republished: 4, recipientsResent: 7 });
    expect(asked).toEqual([{
        url: 'http://api/api/admin/operations/realtime',
        headers: { authorization: 'Bearer token', 'x-client-id': 'bob' }
    }]);
});

it('rejects a refusal, and an answer without the counts, rather than answer 0', async () => {
    await expect(readFrom(403, {})).rejects.toThrow('HTTP 403');
    await expect(readFrom(200, { groupFormation: { metrics: { wsLiveResend: { republished: 4 } } } })).rejects.toThrow('no counts');
});
