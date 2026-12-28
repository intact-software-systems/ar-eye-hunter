import type { APIResponse } from '@playwright/test';
import { expect, it } from 'vitest';

import type { AdminOperationInput } from '../../../../../tests/playwright/rallar-black-box/alm-severe-environment/read-admin-operation.ts';
import { readApiMode } from '../../../../../tests/playwright/rallar-black-box/alm-severe-environment/read-api-mode.ts';
import { readServerResends } from '../../../../../tests/playwright/rallar-black-box/alm-severe-environment/read-server-resends.ts';

interface Asked {
    readonly url: string;
    readonly headers: Readonly<Record<string, string>> | undefined;
}

/** A read of an API that answers every request alike, and the requests it was asked. */
function toApi(status: number, body: object): Readonly<{ asked: readonly Asked[]; input: AdminOperationInput; }> {
    const asked: Asked[] = [];
    const response: Pick<APIResponse, 'ok' | 'status' | 'json' | 'dispose'> = {
        ok: () => status === 200,
        status: () => status,
        json: async () => body,
        dispose: async () => undefined
    };
    return {
        asked,
        input: {
            request: {
                get: async (url, options) => {
                    asked.push({ url, headers: options?.headers });
                    return response as APIResponse;
                }
            },
            apiListenBaseUrl: 'http://api',
            session: { accessToken: 'token', clientId: 'bob' }
        }
    };
}

it('reads the counts of the live resend from the administrator\'s realtime read, past the relays', async () => {
    const body = { groupFormation: { metrics: { wsLiveResend: { republished: 4, recipientsResent: 7, failed: 1 } } } };
    const { asked, input } = toApi(200, body);

    expect(await readServerResends(input)).toEqual({ republished: 4, recipientsResent: 7 });
    expect(asked).toEqual([{
        url: 'http://api/api/admin/operations/realtime',
        headers: { authorization: 'Bearer token', 'x-client-id': 'bob' }
    }]);
});

it('reads the database the API runs on from the administrator\'s system read', async () => {
    const { asked, input } = toApi(200, { configuration: { sqlBackend: 'pglite-memory', dbPubSub: 'disabled' } });

    expect(await readApiMode(input)).toBe('pglite-memory');
    expect(asked.map(({ url }) => url)).toEqual(['http://api/api/admin/operations/system']);
});

it('rejects a refusal, and an answer without what was asked, rather than answer 0 or a database of its own', async () => {
    const withoutCounts = { groupFormation: { metrics: { wsLiveResend: { republished: 4 } } } };

    await expect(readServerResends(toApi(403, {}).input)).rejects.toThrow('HTTP 403');
    await expect(readServerResends(toApi(200, withoutCounts).input)).rejects.toThrow('no counts');
    await expect(readApiMode(toApi(200, { configuration: {} }).input)).rejects.toThrow('does not name the database');
});
