import type { APIRequestContext } from '@playwright/test';

import type { AuthSession } from '@shared/api/api-config.ts';

import type { RallarBlackBoxTestRecord } from '../../../../packages/shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { decodeRecord } from '../../../../packages/shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import { readDisposedResponse } from '../read-disposed-response.ts';

export interface AdminOperationInput {
    readonly request: Pick<APIRequestContext, 'get'>;
    /** Where the API itself listens, so that no relay is in the way of a reading. */
    readonly apiListenBaseUrl: string;
    /** An administrator's. */
    readonly session: Pick<AuthSession, 'accessToken' | 'clientId'>;
}

/** A server that takes longer has given no answer. */
const READING_TIMEOUT_MS = 5000;

/** One administrator's read of the API; rejects where the server refuses it. */
export async function readAdminOperation(
    { request, apiListenBaseUrl, session }: AdminOperationInput,
    operation: 'realtime' | 'system'
): Promise<RallarBlackBoxTestRecord> {
    const headers = { authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId };
    const url = `${apiListenBaseUrl}/api/admin/operations/${operation}`;
    return await readDisposedResponse(
        await request.get(url, { headers, timeout: READING_TIMEOUT_MS }),
        async (response) => {
            if (!response.ok()) {
                throw new Error(`HTTP ${response.status()}`);
            }
            return decodeRecord(await response.json());
        }
    );
}
