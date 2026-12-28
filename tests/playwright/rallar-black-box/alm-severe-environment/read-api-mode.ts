import { decodeRecord } from '../../../../packages/shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';

import { readAdminOperation, type AdminOperationInput } from './read-admin-operation.ts';

/** The database the API itself runs on, `postgres` or a `pglite` one; rejects where it answers none. */
export async function readApiMode(input: AdminOperationInput): Promise<string> {
    const { sqlBackend } = decodeRecord((await readAdminOperation(input, 'system')).configuration);
    if (typeof sqlBackend !== 'string' || sqlBackend === '') {
        throw new Error('the answer does not name the database of the API');
    }
    return sqlBackend;
}
