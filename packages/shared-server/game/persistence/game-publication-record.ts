import { discoveryAliases } from '@shared/api/discovery/discovery-aliases.ts';
import { isGamePublicationId } from '@shared/api/discovery/game-publication.ts';
import {
    requireEpoch,
    requireExactKeys,
    requireOneOf,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import type { GroupRef, GroupScope } from '@shared/api/group-types.ts';

import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import {
    decodeGroupStateGroupStorageKey,
    groupStateGroupStorageKey,
    groupStateScopeStorageKey
} from '../../rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    decodeRuntimeStateRow,
    type RuntimeStateDatabaseRow
} from '../../runtime-state/postgres/runtime-state-row-codec.ts';
import { toExclusivePrefixEnd } from '../../runtime-state/postgres/runtime-state-sql-values.ts';
import type { RuntimeStateEntry } from '../../runtime-state/runtime-state-repository.ts';
import type { PlayerConsent, PublicationRecord } from '../game-publication-policy.ts';

export const GAME_PUBLICATIONS_NAMESPACE = 'game:publications';
export const GAME_PUBLICATION_PAGE_SIZE = 24;

export interface StoredPublication {
    readonly ref: GroupRef;
    readonly entry: RuntimeStateEntry;
    readonly record: PublicationRecord;
}

/** Discovery returns only candidates. Neither a stored listing nor its opaque id grants access. */
export async function readListedGames(
    database: PSqlSql,
    scope: GroupScope,
    selection: { id: string; } | { afterKey: string | null; }
): Promise<readonly StoredPublication[]> {
    const prefix = groupStateScopeStorageKey(scope) + ':group=';
    const id = 'id' in selection ? selection.id : null;
    const start = 'afterKey' in selection ? selection.afterKey ?? prefix : prefix;
    const rows = await database<RuntimeStateDatabaseRow[]>`
        select store_namespace, store_key, store_value, updated_ts, expire_at_ts, revision
        from runtime_state_store
        where store_namespace = ${GAME_PUBLICATIONS_NAMESPACE}
          and store_key collate "C" > ${start}
          and store_key collate "C" < ${toExclusivePrefixEnd(prefix)}
          and expire_at_ts > now()
          and store_value::jsonb ->> 'id' is not null
          and (${id}::text is null or store_value::jsonb ->> 'id' = ${id}::text)
        order by store_key collate "C"
        limit ${GAME_PUBLICATION_PAGE_SIZE}
    `;
    const ids = new Set<string>();
    return rows.map((row) => {
        const entry = decodeRuntimeStateRow(row);
        const ref = decodeGroupStateGroupStorageKey(entry.key);
        const record = decodePublicationRecord(ref, entry);
        if (
            !entry.key.startsWith(prefix) || entry.key <= start ||
            row.store_namespace !== GAME_PUBLICATIONS_NAMESPACE ||
            !record.id || id && record.id !== id || ids.has(record.id)
        ) {
            throw new TypeError('Invalid game publication index');
        }
        ids.add(record.id);
        return { ref, entry, record };
    });
}

export function decodePublicationRecord(ref: GroupRef, entry: RuntimeStateEntry): PublicationRecord {
    const value = requireRecord(JSON.parse(entry.value), 'Stored publication');
    requireExactKeys(
        value,
        ['key', 'occurrence', 'revision', 'consents', 'id', 'watch', 'exhibition'],
        'Stored publication'
    );
    const { key, occurrence, revision, id, watch, exhibition } = value;
    requireEpoch(revision, 'Publication version');
    if (
        !revision || key !== groupStateGroupStorageKey(ref) || key !== entry.key ||
        typeof occurrence !== 'string' || !/^[0-9a-f]{64}$/.test(occurrence) ||
        typeof watch !== 'boolean' || typeof exhibition !== 'boolean' ||
        !Array.isArray(value.consents) || value.consents.length > 6 ||
        (id !== null && !isGamePublicationId(id)) || (id === null ? watch || exhibition : value.consents.length < 2)
    ) {
        throw new TypeError('Invalid stored publication');
    }
    const consents = value.consents.map(decodeConsent);
    if (
        new Set(consents.map((row) => row.principalId)).size !== consents.length ||
        consents.some((row, index) => index > 0 && row.sessionId <= consents[index - 1].sessionId)
    ) {
        throw new TypeError('Duplicate or unordered game consent');
    }
    return { key, occurrence, revision, consents, id, watch, exhibition };
}

function decodeConsent(raw: unknown): PlayerConsent {
    const row = requireRecord(raw, 'Player consent');
    requireExactKeys(row, ['sessionId', 'principalId', 'alias'], 'Player consent');
    const { sessionId, principalId, alias } = row;
    requireString(sessionId, 'Player');
    requireString(principalId, 'Account');
    return {
        sessionId,
        principalId,
        alias: alias === null ? null : requireOneOf(alias, discoveryAliases, 'Alias')
    };
}
