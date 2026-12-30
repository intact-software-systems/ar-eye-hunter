import { describe, expect, it } from 'vitest';

import {
    computeStateEventRetention,
    STATE_EVENT_RETENTION_PAGE_SIZE,
    validateStateEventRetention,
    type StateEventRetentionRead
} from '@shared-server/rallar-system/state-events/retention/compute-state-event-retention.ts';
import { isStateEventCursorExpired, toKeptStateEventPageQuery } from '@shared-server/rallar-system/state-events/retention/kept-state-event-page.ts';
import { startStateEventRetention } from '@shared-server/rallar-system/state-events/retention/start-state-event-retention.ts';
import {
    computeStateEventCutoffs,
    decodeStateEventRetentionCommand,
    isStateEventPastKeptTime,
    type StateEventRetention
} from '@shared-server/rallar-system/state-events/retention/state-event-retention.ts';
import { listStateEventsPage } from '@shared-server/rallar-system/state-events/state-event-listing.ts';

import { createManualTimers } from '../../../../shared/resilience/manual-timers.ts';
import { TEST_STATE_EVENT_RETENTION_LIMITS as LIMITS } from './test-state-event-retention-limits.ts';

const NOW = 1_800_000_000_000;
const CUTOFFS = computeStateEventCutoffs(LIMITS, NOW);

function toRead(events: readonly Partial<StateEventRetention.StoredEvent>[]): StateEventRetentionRead {
    return {
        command: { table: 'group', observedAtEpochMs: NOW },
        cutoffs: CUTOFFS,
        events: events.map((event, index) => ({
            applicationId: 'app',
            workspaceKey: 'workspace',
            ownerId: 'room',
            eventId: `event-${index}`,
            eventType: 'member-joined',
            occurredAtEpochMs: 0,
            ...event
        }))
    };
}

function toCursorQuery(ageMs: number, eventTypes?: readonly string[]) {
    return { eventTypes, after: { snapshotVersion: 1, occurredAtEpochMs: NOW - ageMs, eventId: 'event' } };
}

describe('the kept time of an event', () => {
    it.each(['group', 'client'] as const)('keeps a %s event at its limit and lets it go one millisecond later', (table) => {
        for (const [eventType, keptMs] of [['session-heartbeat', LIMITS.heartbeatMs], ['session-connected', LIMITS.historyMs]] as const) {
            expect(isStateEventPastKeptTime(table, { eventType, occurredAtEpochMs: NOW - keptMs }, CUTOFFS)).toBe(false);
            expect(isStateEventPastKeptTime(table, { eventType, occurredAtEpochMs: NOW - keptMs - 1 }, CUTOFFS)).toBe(true);
        }
    });

    it('never lets an event of an unknown type go', () => {
        expect(isStateEventPastKeptTime('group', { eventType: 'later-invention', occurredAtEpochMs: 0 }, CUTOFFS)).toBe(false);
    });

    it('expires a cursor by the history limit, and by the heartbeat limit when only heartbeats are asked for', () => {
        expect(isStateEventCursorExpired({}, CUTOFFS)).toBe(false);
        expect(isStateEventCursorExpired(toCursorQuery(LIMITS.historyMs), CUTOFFS)).toBe(false);
        expect(isStateEventCursorExpired(toCursorQuery(LIMITS.historyMs + 1), CUTOFFS)).toBe(true);
        expect(isStateEventCursorExpired(toCursorQuery(LIMITS.heartbeatMs, ['session-heartbeat']), CUTOFFS)).toBe(false);
        expect(isStateEventCursorExpired(toCursorQuery(LIMITS.heartbeatMs + 1, ['session-heartbeat']), CUTOFFS)).toBe(true);
        expect(isStateEventCursorExpired(toCursorQuery(LIMITS.heartbeatMs + 1, ['session-heartbeat', 'member-left']), CUTOFFS)).toBe(false);
    });

    it.each([[undefined], [['session-heartbeat']], [['session-heartbeat', 'member-left']]])(
        'hands out no cursor it then refuses, also when heartbeats are kept longer than history (%j)',
        (eventTypes) => {
            for (const limits of [LIMITS, { historyMs: LIMITS.heartbeatMs, heartbeatMs: LIMITS.historyMs }]) {
                const cutoffs = computeStateEventCutoffs(limits, NOW);
                const events = ['session-heartbeat', 'member-left'].flatMap((eventType) =>
                    [LIMITS.historyMs + 1, LIMITS.historyMs, LIMITS.heartbeatMs + 1, LIMITS.heartbeatMs].map((ageMs) => ({
                        eventId: `${eventType}-${ageMs}`,
                        eventType,
                        snapshotVersion: 1,
                        occurredAtEpochMs: NOW - ageMs
                    }))
                );
                const page = listStateEventsPage(events, toKeptStateEventPageQuery({ eventTypes }, cutoffs));
                expect(page.events.length).toBeGreaterThan(0);
                for (const event of page.events) {
                    expect(isStateEventPastKeptTime('group', event, cutoffs)).toBe(false);
                    expect(isStateEventCursorExpired({ eventTypes, after: event }, cutoffs)).toBe(false);
                }
            }
        }
    );
});

describe('the computed page', () => {
    it('writes nothing for an empty page', () => {
        const read = toRead([]);
        const computed = computeStateEventRetention(read);
        expect(computed).toEqual({ deletion: null, result: { table: 'group', observedAtEpochMs: NOW, expiredEventCount: 0 } });
        expect(validateStateEventRetention(read, computed)).toEqual([]);
    });

    it('refuses an event inside its kept time, an oversized page and a changed deletion', () => {
        const kept = toRead([{ occurredAtEpochMs: 0 }, { eventId: 'kept', occurredAtEpochMs: NOW - LIMITS.historyMs }]);
        expect(validateStateEventRetention(kept, computeStateEventRetention(kept)).map((issue) => issue.path)).toEqual(['events.kept']);

        const oversized = toRead(Array.from({ length: STATE_EVENT_RETENTION_PAGE_SIZE + 1 }, () => ({})));
        expect(validateStateEventRetention(oversized, computeStateEventRetention(oversized)).map((issue) => issue.path)).toEqual(['events']);

        const read = toRead([{}]);
        const computed = computeStateEventRetention(read);
        expect(validateStateEventRetention(read, computed)).toEqual([]);
        expect(validateStateEventRetention(read, { ...computed, deletion: null })).not.toEqual([]);
    });

    it('decodes only an exact command', () => {
        const command = { table: 'client', observedAtEpochMs: NOW };
        expect(decodeStateEventRetentionCommand(command)).toEqual(command);
        expect(() => decodeStateEventRetentionCommand({ ...command, table: 'rooms' })).toThrow(TypeError);
        expect(() => decodeStateEventRetentionCommand({ ...command, limitMs: 1 })).toThrow(TypeError);
    });
});

describe('the retention timer', () => {
    it('names both tables once an interval, by the interval and not by the moment, until it is stopped', async () => {
        const timers = createManualTimers(60_000 * 100 + 17);
        const commands: StateEventRetention.Command[] = [];
        const stop = startStateEventRetention({
            timers,
            now: timers.nowMs,
            intervalMs: 60_000,
            onFailure: (error) => {
                throw error;
            },
            enqueue: async (command) => {
                commands.push(command);
            }
        });
        expect(commands).toEqual([]);
        await timers.advance(60_000);
        expect(commands).toEqual([
            { table: 'group', observedAtEpochMs: 60_000 * 101 },
            { table: 'client', observedAtEpochMs: 60_000 * 101 }
        ]);
        await stop();
        await timers.advance(180_000);
        expect(commands).toHaveLength(2);
    });
});
