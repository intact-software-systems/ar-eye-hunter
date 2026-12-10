import { onTestFinished } from 'vitest';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import {
    createALOutboundAdmissionStore,
    type ALOutboundAdmissionStore
} from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { toALOutboundCanonicalKey } from '@shared/alm/outbound/al-outbound-canonical-message.ts';

import { createOutboundMessage } from '../../../shared/alm/outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload, type OutboundTestPayload } from '../../../shared/alm/outbound-test-payload.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { deleteALOutboundNamespaceRows } from './delete-al-outbound-namespace-rows.ts';

/** An outbound admission store over PostgreSQL in a namespace of its own, whose rows the test's end deletes. */
export async function createPSqlOutboundTestStore(
    namespacePrefix: string
): Promise<ALOutboundAdmissionStore<OutboundTestPayload>> {
    const namespace = `${namespacePrefix}-${crypto.randomUUID()}`;
    const canonicalKey = toALOutboundCanonicalKey(namespace, createOutboundMessage('any-message'));
    const sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
    onTestFinished(async () => {
        try {
            await deleteALOutboundNamespaceRows(sql, namespace, canonicalKey);
        }
        finally {
            await sql.end();
        }
    });
    return createALOutboundAdmissionStore({
        nowMs: Date.now,
        namespace,
        canonicalScope: namespace,
        decodePrepared: decodeOutboundTestPayload,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention(),
        backend: new PSqlAdmissionWorkBackend({ sql, namespace, nowMs: Date.now })
    });
}
