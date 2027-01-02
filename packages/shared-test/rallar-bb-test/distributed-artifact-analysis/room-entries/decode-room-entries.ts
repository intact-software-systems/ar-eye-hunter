import type { JsonValue } from '../../../json-compare/compare-json-values.ts';
import { decodeNonNegativeInteger, decodeRecord } from '../../runtime/decode-runtime-result-values.ts';

import type { AgentRoomEntries, RoomEntries } from './compute-room-entries.ts';

/** A run's `RoomEntries` read from a file; `undefined` where a count or a noted agent cannot be read. */
export function decodeRoomEntries(value: JsonValue | undefined): RoomEntries | undefined {
    const record = decodeRecord(value);
    const counts = decodeCounts(record);
    const agents = decodeNonNegativeInteger(record.agents);
    const agentsWithJoin = decodeNonNegativeInteger(record.agentsWithJoin);
    const noted = Array.isArray(record.noted) ? record.noted.map(decodeAgentRoomEntries) : undefined;
    return counts === undefined || agents === undefined || agentsWithJoin === undefined ||
            !noted?.every((agent) => agent !== undefined)
        ? undefined
        : { agents, agentsWithJoin, ...counts, noted };
}

function decodeAgentRoomEntries(value: JsonValue): AgentRoomEntries | undefined {
    const record = decodeRecord(value);
    const counts = decodeCounts(record);
    return counts === undefined || typeof record.agentId !== 'string'
        ? undefined
        : { agentId: record.agentId, ...counts };
}

function decodeCounts(record: ReturnType<typeof decodeRecord>): Omit<AgentRoomEntries, 'agentId'> | undefined {
    const joins = decodeNonNegativeInteger(record.joins);
    const answered503 = decodeNonNegativeInteger(record.answered503);
    const askedAgain = decodeNonNegativeInteger(record.askedAgain);
    const returns = decodeNonNegativeInteger(record.returns);
    const longestJoinMs = record.longestJoinMs === null ? null : decodeNonNegativeInteger(record.longestJoinMs);
    return joins === undefined || answered503 === undefined || askedAgain === undefined || returns === undefined ||
            longestJoinMs === undefined
        ? undefined
        : { joins, answered503, askedAgain, longestJoinMs, returns };
}
