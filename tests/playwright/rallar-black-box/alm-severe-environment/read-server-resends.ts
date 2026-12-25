import type { APIRequestContext } from '@playwright/test';

import type { AuthSession } from '@shared/api/api-config.ts';

import type { AlmSevereServerResendCounts } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-run-evidence.ts';
import {
    decodeNonNegativeInteger,
    decodeRecord
} from '../../../../packages/shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import { readDisposedResponse } from '../read-disposed-response.ts';

export interface ReadServerResendsInput {
    readonly request: Pick<APIRequestContext, 'get'>;
    /** Where the API itself listens, so that no relay is in the way of a reading. */
    readonly apiListenBaseUrl: string;
    /** An administrator's. */
    readonly session: Pick<AuthSession, 'accessToken' | 'clientId'>;
}

/** A server that takes longer has given no count for the end of the phase. */
const READING_TIMEOUT_MS = 5000;

/** What the WS server's live resend has published again since the API process started; rejects where it answers none. */
export async function readServerResends(
    { request, apiListenBaseUrl, session }: ReadServerResendsInput
): Promise<AlmSevereServerResendCounts> {
    const headers = { authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId };
    const url = `${apiListenBaseUrl}/api/admin/operations/realtime`;
    return await readDisposedResponse(
        await request.get(url, { headers, timeout: READING_TIMEOUT_MS }),
        async (response) => {
            if (!response.ok()) {
                throw new Error(`HTTP ${response.status()}`);
            }
            const { metrics } = decodeRecord(decodeRecord(await response.json()).groupFormation);
            const resends = decodeRecord(decodeRecord(metrics).wsLiveResend);
            const republished = decodeNonNegativeInteger(resends.republished);
            const recipientsResent = decodeNonNegativeInteger(resends.recipientsResent);
            if (republished === undefined || recipientsResent === undefined) {
                throw new Error('the answer holds no counts of the live resend');
            }
            return { republished, recipientsResent };
        }
    );
}
