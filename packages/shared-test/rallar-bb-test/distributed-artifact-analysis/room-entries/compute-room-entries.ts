import type { JsonComparisonObject, JsonValue } from '../../../json-compare/compare-json-values.ts';
import { decodeNonNegativeInteger, decodeRecord } from '../../runtime/decode-runtime-result-values.ts';

const RETURN_TOPIC = 'rallar.browser.rejoin.completed';
/** A connect and its way back state each room join once, under one of these topics, as `data.roomJoin`. */
const ROOM_JOIN_TOPICS: readonly string[] = [
    'rallar.browser.connect.phase_completed',
    'rallar.browser.connect.phase_failed',
    'rallar.browser.rejoin.connect_interrupted',
    'rallar.browser.rejoin.attempt_failed',
    RETURN_TOPIC
];

interface RoomEntryCounts {
    /** The room joins that ended, those that failed and those of a return among them. */
    readonly joins: number;
    readonly answered503: number;
    /** How often a join was asked again after a 503. */
    readonly askedAgain: number;
    /** The longest join with all its repeats; `null` where none is recorded. */
    readonly longestJoinMs: number | null;
    /** How often a page came back into its room after it was hidden, offline or cut off. */
    readonly returns: number;
}

export interface AgentRoomEntries extends RoomEntryCounts {
    readonly agentId: string;
}

/** How a run's pages got into their room. It is stated for every run, so a pass does not hide a slow join. */
export interface RoomEntries extends RoomEntryCounts {
    readonly agents: number;
    /** The agents that stated a join. One that died or ran out of time in its join states none. */
    readonly agentsWithJoin: number;
    /** Each agent that was answered 503 or came back. */
    readonly noted: readonly AgentRoomEntries[];
}

interface RoomJoin {
    readonly answered503: number;
    readonly askedAgain: number;
    readonly durationMs: number;
}

/** Whether a recorded event holds what `computeRoomEntries` reads. */
export function isRoomEntryEvent(event: JsonComparisonObject): boolean {
    return event.topic === RETURN_TOPIC || decodeRoomJoin(event) !== undefined;
}

export function computeRoomEntries(agentIds: readonly string[], eventRows: readonly JsonValue[]): RoomEntries {
    const eventsByAgentId = Map.groupBy(
        // A replayed row repeats one that is there.
        eventRows.map(decodeRecord).filter(({ replayed }) => !replayed),
        ({ agentId }) => agentId
    );
    const agents = agentIds.map((agentId) =>
        toAgentRoomEntries(agentId, (eventsByAgentId.get(agentId) ?? []).map(({ value }) => decodeRecord(value)))
    );
    return {
        agents: agents.length,
        agentsWithJoin: agents.filter(({ joins }) => joins > 0).length,
        joins: sum(agents, 'joins'),
        answered503: sum(agents, 'answered503'),
        askedAgain: sum(agents, 'askedAgain'),
        longestJoinMs: agents.reduce<number | null>(
            (longest, { longestJoinMs }) => longestJoinMs === null ? longest : Math.max(longest ?? 0, longestJoinMs),
            null
        ),
        returns: sum(agents, 'returns'),
        noted: agents.filter(({ answered503, returns }) => answered503 > 0 || returns > 0)
    };
}

function toAgentRoomEntries(
    agentId: string,
    events: readonly ReturnType<typeof decodeRecord>[]
): AgentRoomEntries {
    const joins = events.map(decodeRoomJoin).filter((join) => join !== undefined);
    return {
        agentId,
        joins: joins.length,
        answered503: joins.reduce((total, join) => total + join.answered503, 0),
        askedAgain: joins.reduce((total, join) => total + join.askedAgain, 0),
        longestJoinMs: joins.length === 0 ? null : Math.max(...joins.map(({ durationMs }) => durationMs)),
        returns: events.filter(({ topic }) => topic === RETURN_TOPIC).length
    };
}

function decodeRoomJoin({ topic, payload }: ReturnType<typeof decodeRecord>): RoomJoin | undefined {
    if (typeof topic !== 'string' || !ROOM_JOIN_TOPICS.includes(topic)) {
        return undefined;
    }
    const roomJoin = decodeRecord(decodeRecord(decodeRecord(payload).data).roomJoin);
    const answered503 = decodeNonNegativeInteger(roomJoin.answered503);
    const askedAgain = decodeNonNegativeInteger(roomJoin.askedAgain);
    const durationMs = decodeNonNegativeInteger(roomJoin.durationMs);
    return answered503 === undefined || askedAgain === undefined || durationMs === undefined
        ? undefined
        : { answered503, askedAgain, durationMs };
}

function sum(agents: readonly AgentRoomEntries[], count: 'joins' | 'answered503' | 'askedAgain' | 'returns'): number {
    return agents.reduce((total, agent) => total + agent[count], 0);
}
