import { toWsConnectionHolderGenerationKeySuffix } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record.ts';
import { CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import postgres from 'postgres';

/**
 * Reads the run's own database directly: whether a socket's disconnect has run shows nowhere else, since one that
 * rightly retires nothing changes no snapshot and sends no frame.
 */
export class SessionOwnershipProofPostgres {
    readonly #sql: ReturnType<typeof postgres>;

    constructor(databaseUrl: string) {
        this.#sql = postgres(databaseUrl, { max: 1 });
    }

    /** Whether the connection generation has a holder record: its connect wrote it, only its own disconnect deletes it. */
    async hasHolderRecord(sessionId: string, generationId: string): Promise<boolean> {
        const suffix = toWsConnectionHolderGenerationKeySuffix({ sessionId, generationId });
        const rows = await this.#sql`
            select 1 from runtime_state_store
            where store_namespace = ${CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE}
              and right(store_key, length(${suffix})) = ${suffix}
        `;
        return rows.length > 0;
    }

    async close(): Promise<void> {
        await this.#sql.end();
    }
}
