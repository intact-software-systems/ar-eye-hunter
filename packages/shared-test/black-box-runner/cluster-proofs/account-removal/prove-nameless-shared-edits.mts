import assert from 'node:assert/strict';
import type postgres from 'postgres';

import type { RallarCrdtDocumentRef } from '@shared/crdt/crdt-types.ts';

import type { AccountRemovalPeople, ProofPerson } from './account-removal-people.mts';

/** The queue and its results end by themselves, so this search leaves them out. */
const TABLES_THAT_EMPTY_THEMSELVES = ['resource_inbox', 'resource_inbox_results'];

export interface NamelessSharedEditsInput {
    readonly sql: postgres.Sql;
    readonly people: AccountRemovalPeople;
    readonly admin: ProofPerson;
    readonly leaver: ProofPerson;
    readonly friend: ProofPerson;
    readonly document: RallarCrdtDocumentRef;
}

/** The edits of the removed person are all there without the name, and the friend and an administrator can read them. */
export async function proveNamelessSharedEdits(input: NamelessSharedEditsInput): Promise<void> {
    const { sql, people, admin, leaver, friend, document } = input;
    assert.deepEqual(await readLastingTablesNaming(sql, leaver.username), []);
    const authors = await sql`select distinct actor_id, principal_id from crdt_updates order by actor_id`;
    assert.deepEqual(authors.map((row) => [row.actor_id, row.principal_id]), [
        ['removed account', 'removed account'],
        [friend.clientId, friend.username]
    ]);
    const catchUp = await people.read(friend, '/api/crdt/catch-up', { document, afterSequence: 0 });
    assert.equal(catchUp.page.records.length, 2, JSON.stringify(catchUp));
    const integrity = await people.read(admin, '/api/crdt/admin/documents/integrity', document);
    assert.equal(integrity.valid, true, JSON.stringify(integrity));
}

/** The tables in which a row without an end contains the text. Every table of the database is searched. */
export async function readLastingTablesNaming(sql: postgres.Sql, text: string): Promise<readonly string[]> {
    const tables = await sql<{ name: string; }[]>`
        select table_name as name from information_schema.tables
        where table_schema = current_schema() and table_type = 'BASE TABLE' order by table_name`;
    assert.ok(tables.length >= 12, 'The search must see the whole database');
    const naming: string[] = [];
    for (const { name } of tables.filter((table) => !TABLES_THAT_EMPTY_THEMSELVES.includes(table.name))) {
        const ending = name === 'runtime_state_store' ? sql`and expire_at_ts > now() + interval '1 year'` : sql``;
        const rows = await sql`
            select 1 from ${sql(name)} as stored where stored::text like ${`%${text}%`} ${ending} limit 1`;
        if (rows.length > 0) {
            naming.push(name);
        }
    }
    return naming;
}
