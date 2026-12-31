import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { insertRuntimeState } from '../../../runtime-state/postgres/insert-runtime-state.ts';

import { writeAppOutboxInserts } from '../../app-outbox/app-outbox-insert.ts';
import type {
    AuthMutationComputed,
    AuthMutationResult,
    AuthPersistenceOperation
} from './auth-mutation-contracts.ts';

export async function writeAuthMutation(
    transaction: PSqlSql,
    computed: AuthMutationComputed
): Promise<AuthMutationResult> {
    for (const operation of computed.persistence.operations) {
        await writeAuthPersistenceOperation(transaction, operation);
    }
    if (computed.persistence.logoutOutboxes.length > 0) {
        await writeAppOutboxInserts(transaction, computed.persistence.logoutOutboxes);
    }
    return computed.result;
}

export async function writeAuthPersistenceOperation(
    transaction: PSqlSql,
    operation: AuthPersistenceOperation
): Promise<void> {
    switch (operation.kind) {
        case 'insert': {
            await insertRuntimeState(transaction, operation);
            return;
        }
        case 'update': {
            const rows = await transaction<Array<{ revision: number | string; }>>`
                update runtime_state_store
                set store_value = ${operation.value},
                    expire_at_ts = ${operation.expireAtIsoTimestamp},
                    updated_ts = now(),
                    revision = revision + 1
                where store_namespace = ${operation.namespace}
                  and store_key = ${operation.key}
                  and revision = ${operation.expectedRevision}
                returning revision
            `;
            requireApplied(rows);
            return;
        }
        case 'delete': {
            const rows = await transaction<Array<{ revision: number | string; }>>`
                delete from runtime_state_store
                where store_namespace = ${operation.namespace}
                  and store_key = ${operation.key}
                  and revision = ${operation.expectedRevision}
                returning revision
            `;
            requireApplied(rows);
        }
    }
}

function requireApplied(rows: readonly Readonly<{ revision: number | string; }>[]): void {
    if (rows.length === 0) {
        throw new RuntimeStateWriteConflictError();
    }
}
