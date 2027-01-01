import { useEffect, useState } from 'react';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { listStateGroups } from '@shared-web/browser/state-read/state-snapshot-http-api.ts';
import { readSession } from '@shared/api/auth.ts';
import type { GroupSnapshot, PrincipalId } from '@shared/api/group-types.ts';

import type { FriendVisit } from '../game-night/game-night-navigation.ts';
import { readOpponents } from '../opponents/opponents.ts';
import { scope } from '../table-participants.ts';
import { resolveJoinedTable, resolveKeptBoard } from './kept-table.ts';

/** A table to return to, with what tells it from the others. */
export interface RunningTable {
    readonly visit: FriendVisit;
    /** Undefined when this browser could not store it. */
    readonly openedAtEpochMs: number | undefined;
    /** The name that the player gave the friend on this device. */
    readonly friend: string | undefined;
}

export interface RunningTables {
    readonly tables: readonly RunningTable[];
    /** The stored login has ended, so nobody knows whether it has tables. */
    readonly needsSignIn: boolean;
}

const noTables: RunningTables = { tables: [], needsSignIn: false };

/** The account's tables to return to, newest first. The server knows them, so they show on every device. */
export function toRunningTables(
    snapshots: readonly GroupSnapshot[],
    principalId: PrincipalId,
    names: ReadonlyMap<PrincipalId, string>
): readonly RunningTable[] {
    return snapshots
        .filter((snapshot) => {
            const table = resolveJoinedTable(snapshot, principalId);
            return table && resolveKeptBoard(table.game) && isOpenToFriend(snapshot, principalId);
        })
        .toSorted((a, b) => b.group.created.atEpochMs - a.group.created.atEpochMs)
        .map(({ group, members }) => ({
            visit: { groupId: group.groupId, principalId, series: '' },
            openedAtEpochMs: group.created.atEpochMs,
            friend: members
                .filter((member) => member.principalId !== principalId && member.status === 'active')
                .map((member) => names.get(member.principalId))
                .at(0)
        }));
}

/** A direct invitation that its receiver did not accept leaves a room that nobody else can enter. */
function isOpenToFriend({ group, members }: GroupSnapshot, principalId: PrincipalId): boolean {
    return group.joinMode !== 'invite-only' ||
        members.some((member) => member.principalId !== principalId && member.joined !== null);
}

/** Reads the running tables of the signed-in account for each new `account` and `attempt`; none while nobody is signed in. */
export function useRunningTables(account: string | undefined, attempt: number): RunningTables {
    const [running, setRunning] = useState(noTables);
    useEffect(() => {
        setRunning(noTables);
        const session = readSession();
        if (!account || !session) {
            return;
        }
        const lifetime = new AbortController();
        void readRunningTables(session.clientId, lifetime.signal).then((read) => {
            if (!lifetime.signal.aborted) {
                setRunning(read);
            }
        });
        return () => lifetime.abort();
    }, [account, attempt]);
    return running;
}

/** The library also serves players without a connection, who get no tables. */
async function readRunningTables(principalId: PrincipalId, signal: AbortSignal): Promise<RunningTables> {
    try {
        const snapshots = await listStateGroups(scope, { signal });
        const names = snapshots.length > 0 ? await readOpponents(principalId).catch(() => []) : [];
        return { tables: toRunningTables(snapshots, principalId, new Map(names)), needsSignIn: false };
    }
    catch (error) {
        return { tables: [], needsSignIn: error instanceof ApiHttpError && error.status === 401 };
    }
}
