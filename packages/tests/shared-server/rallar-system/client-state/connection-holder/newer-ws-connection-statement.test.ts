import { describe, expect, it } from 'vitest';

import { createPSqlNewerWsConnectionReader } from '@shared-server/rallar-system/client-state/connection-holder/postgres/create-p-sql-newer-ws-connection-reader.ts';
import { clientStateSessionStorageKey } from '@shared-server/rallar-system/client-state/persistence/client-state-session-storage-key.ts';
import type { PSqlParameter, PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';

const SCOPE = { applicationId: 'app', workspaceId: 'ws', principalId: 'principal', clientInstanceId: 'instance' };

/** As PostgreSQL `reverse()` does it: by character, never by UTF-16 unit. */
function reverse(text: string): string {
    return Array.from(text).reverse().join('');
}

async function readStatementValues(sessionId: string): Promise<readonly PSqlParameter[]> {
    const statements: (readonly PSqlParameter[])[] = [];
    const sql = ((_strings: TemplateStringsArray, ...values: readonly PSqlParameter[]) => {
        statements.push(values);
        return Promise.resolve([]);
    }) as PSqlSql;
    await createPSqlNewerWsConnectionReader(sql).readNewerConnections([{ sessionId, generationVersion: 1 }]);
    expect(statements).toHaveLength(1);
    return statements[0] ?? [];
}

describe('The statement that reads the newer connections of held sessions', () => {
    it.each([
        ['a colon', 'tab:1'],
        ['a percent sign', '100%'],
        ['a character outside the basic plane', 'page-\u{1F600}']
    ])('asks for the reversed keys that end as the session row key does, for an id with %s', async (_name, sessionId) => {
        const key = clientStateSessionStorageKey({ ...SCOPE, sessionId });
        const reversedSuffix = reverse(key.slice(key.lastIndexOf(':')));

        const [from, before] = await readStatementValues(sessionId);

        expect(from).toEqual([reversedSuffix]);
        expect(before).toEqual([`${reversedSuffix.slice(0, -1)};`]);
    });
});
