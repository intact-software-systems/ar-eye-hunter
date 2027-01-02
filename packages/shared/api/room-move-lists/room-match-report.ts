import { requireExactKeys, requirePositiveInteger, requireRecord, requireString } from '../exact-object-decoding.ts';
import type { PrincipalId } from '../group-types.ts';

/** What each player of a match reports about it: the rank of every seated player, by the moves it holds. */
export interface RoomMatchReport {
    readonly standings: readonly RoomMatchReport.Standing[];
}

export namespace RoomMatchReport {
    export interface Standing {
        readonly principalId: PrincipalId;
        readonly rank: number;
    }
}

export function decodeRoomMatchReport(value: unknown): RoomMatchReport {
    const report = requireRecord(value, 'Room match report');
    requireExactKeys(report, ['standings'], 'Room match report');
    if (!Array.isArray(report.standings)) {
        throw new TypeError('Room match standings must be a list');
    }
    return {
        standings: report.standings.map((entry) => {
            const standing = requireRecord(entry, 'Room match standing');
            requireExactKeys(standing, ['principalId', 'rank'], 'Room match standing');
            requireString(standing.principalId, 'Room match player');
            requirePositiveInteger(standing.rank, 'Room match rank');
            return { principalId: standing.principalId, rank: standing.rank };
        })
    };
}
