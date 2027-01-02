import { describe, expect, it } from 'vitest';

import {
    computeRoomEntries,
    isRoomEntryEvent
} from '@shared-test/rallar-bb-test/distributed-artifact-analysis/room-entries/compute-room-entries.ts';

function toRow(agentId: string, topic: string, data: object) {
    return { agentId, value: { kind: 'diagnostic', topic, payload: { data: { ...data } } } };
}

function toJoinRow(agentId: string, step: string, [answered503, askedAgain, durationMs]: readonly number[]) {
    return toRow(agentId, `rallar.browser.${step}`, {
        phase: 'room-join',
        roomJoin: { answered503, askedAgain, durationMs }
    });
}

const ROWS = [
    toRow('a', 'rallar.browser.connect.phase_completed', { phase: 'configure' }),
    toJoinRow('a', 'connect.phase_completed', [0, 0, 2_100]),
    toJoinRow('b', 'connect.phase_completed', [2, 2, 70_000]),
    toJoinRow('c', 'connect.phase_failed', [4, 3, 120_000]),
    toJoinRow('d', 'rejoin.connect_interrupted', [0, 0, 900]),
    toRow('d', 'rallar.browser.rejoin.completed', { attempt: 1 }),
    toJoinRow('e', 'rejoin.attempt_failed', [1, 0, 30_000]),
    toJoinRow('e', 'rejoin.completed', [1, 1, 31_000]),
    { ...toJoinRow('a', 'connect.phase_completed', [7, 7, 999_999]), replayed: true },
    toJoinRow('not-planned', 'connect.phase_completed', [9, 9, 999_999])
];

describe('how a run\'s pages got into their room', () => {
    it('counts every 503, every repeat and every return, and keeps the longest join', () => {
        expect(computeRoomEntries(['a', 'b', 'c', 'd', 'e', 'f'], ROWS)).toEqual({
            agents: 6,
            agentsWithJoin: 5,
            joins: 6,
            answered503: 8,
            askedAgain: 6,
            longestJoinMs: 120_000,
            returns: 2,
            noted: [
                { agentId: 'b', joins: 1, answered503: 2, askedAgain: 2, longestJoinMs: 70_000, returns: 0 },
                { agentId: 'c', joins: 1, answered503: 4, askedAgain: 3, longestJoinMs: 120_000, returns: 0 },
                { agentId: 'd', joins: 1, answered503: 0, askedAgain: 0, longestJoinMs: 900, returns: 1 },
                { agentId: 'e', joins: 2, answered503: 2, askedAgain: 1, longestJoinMs: 31_000, returns: 1 }
            ]
        });
    });

    it('states no join time where none was recorded', () => {
        expect(computeRoomEntries(['f'], ROWS)).toMatchObject({ agents: 1, agentsWithJoin: 0, joins: 0, longestJoinMs: null, noted: [] });
    });

    it('keeps exactly the events it reads', () => {
        expect(ROWS.map(({ value }) => isRoomEntryEvent(value))).toEqual([false, ...Array.from({ length: 9 }, () => true)]);
    });
});
