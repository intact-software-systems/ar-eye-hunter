import type { AlmSevereServerResendCounts } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/alm-severe-run-evidence.ts';
import {
    decodeNonNegativeInteger,
    decodeRecord
} from '../../../../packages/shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';

import { readAdminOperation, type AdminOperationInput } from './read-admin-operation.ts';

/** What the WS server's live resend has published again since the API process started; rejects where it answers none. */
export async function readServerResends(input: AdminOperationInput): Promise<AlmSevereServerResendCounts> {
    const { metrics } = decodeRecord((await readAdminOperation(input, 'realtime')).groupFormation);
    const resends = decodeRecord(decodeRecord(metrics).wsLiveResend);
    const republished = decodeNonNegativeInteger(resends.republished);
    const recipientsResent = decodeNonNegativeInteger(resends.recipientsResent);
    if (republished === undefined || recipientsResent === undefined) {
        throw new Error('the answer holds no counts of the live resend');
    }
    return { republished, recipientsResent };
}
