import { useEffect, useState } from 'react';

import { listStateGroups } from '@shared-web/browser/state-read/state-snapshot-http-api.ts';
import { readSession } from '@shared/api/auth.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import type { FriendVisit } from '../game-night/game-night-navigation.ts';
import { scope } from '../table-participants.ts';
import { resolveJoinedTable, resolveKeptBoard } from './kept-table.ts';

/** The account's tables to return to, newest first. The server knows them, so they show on every device. */
export function toRunningTables(snapshots: readonly GroupSnapshot[], principalId: string): readonly FriendVisit[] {
    return snapshots
        .filter((snapshot) => {
            const table = resolveJoinedTable(snapshot, principalId);
            // Without a second member nobody came yet, and the table closes when its creator leaves the page.
            return table && resolveKeptBoard(table.game) && snapshot.members.length > 1;
        })
        .toSorted((a, b) => b.group.created.atEpochMs - a.group.created.atEpochMs)
        .map(({ group }) => ({ groupId: group.groupId, principalId, series: '' }));
}

/** Reads the running tables of the signed-in account again for each new `account`; none while nobody is signed in. */
export function useRunningTables(account: string | undefined): readonly FriendVisit[] {
    const [tables, setTables] = useState<readonly FriendVisit[]>([]);
    useEffect(() => {
        setTables([]);
        const principalId = readSession()?.clientId;
        if (!account || !principalId) {
            return;
        }
        const lifetime = new AbortController();
        void listStateGroups(scope, { signal: lifetime.signal })
            .then((snapshots) => setTables(toRunningTables(snapshots, principalId)))
            .catch(() => {
                // The library also serves players without a connection or with an old login.
            });
        return () => lifetime.abort();
    }, [account]);
    return tables;
}
