import { describe, expect, it } from 'vitest';

import { Either } from '@shared/resilience/Either.ts';

import {
    at,
    toAdmittedSend,
    toArrival,
    toInboundAdmission,
    toLifecycle,
    toOutboundAdmission,
    toRefusedCopy,
    toRejoinStep,
    toSendCompleted,
    toSendResult,
    toWorkBatch,
    type PageLogs
} from './alm-severe-page-log.ts';
import { decodeEvidence, toEvidence } from './alm-severe-run-evidence-fixture.ts';

/** The publisher's command 1, sent again after two ended waits, one of them to two peers. */
const RESENDS = [
    'send:command-1:immediate:initial:0:print',
    'send:command-1:immediate:initial:1:print',
    `send:command-1:immediate:${encodeURIComponent('first-hop:command-1:1:1800000003000')}:0:print`,
    `send:command-1:immediate:${encodeURIComponent('repair-hint:command-1:ack-timeout:2:1800000005000')}:0:print`,
    `send:command-1:immediate:${encodeURIComponent('repair-hint:command-1:ack-timeout:2:1800000005000')}:1:print`,
    `send:command-1:immediate:${encodeURIComponent('repair-hint:command-1:session-b:1:2')}:0:print`
];

const EXPIRED_SEND = { at: 1000, stream: 'frames', iteration: 2 } as const;

const LOGS: PageLogs = {
    publisher: [
        toLifecycle(-1000, 'connected', 'session-a'),
        ...toAdmittedSend({ at: -100, stream: 'frames', iteration: 1 }, 'frame-1'),
        ...toAdmittedSend({ at: -90, stream: 'commands', iteration: 1 }, 'command-1'),
        toWorkBatch(100, RESENDS),
        toSendResult({ at: 900, stream: 'commands', iteration: 2 }, { ok: false, error: { message: 'no clock' } }),
        toSendCompleted(1004, EXPIRED_SEND, { msgId: 'frame-2', status: 'expired' }),
        toSendResult(EXPIRED_SEND, { ok: true, value: { msgId: 'frame-2', status: 'expired' } })
    ],
    'joining-publisher': [
        toLifecycle(-900, 'connected', 'session-b'),
        ...toAdmittedSend({ at: 0, stream: 'frames', iteration: 1 }, 'frame-b'),
        ...toAdmittedSend({ at: 10, stream: 'commands', iteration: 1 }, 'command-b'),
        toArrival(30, { msgId: 'command-1', seq: 1, from: 'session-a', kind: 'command' }),
        toWorkBatch(100, ['send:command-b:immediate:initial:0:print']),
        toRefusedCopy(3100, 'command-1'),
        // The server's echo of the page's own message.
        toRefusedCopy(3200, 'command-b')
    ],
    subscriber: [
        toLifecycle(-800, 'connected', 'session-c'),
        toArrival(50, { msgId: 'frame-1', seq: 1, from: 'session-a', kind: 'frame' }),
        toLifecycle(2500, 'disconnected', 'session-c'),
        toRejoinStep(2500, 'disconnected'),
        toRejoinStep(2501, 'attempt_started', { attempt: 1 }),
        toRejoinStep(2600, 'attempt_started', { attempt: 2 }),
        toRejoinStep(2700, 'gave_up', { attempt: 2 }),
        toRejoinStep(4010, 'resume_requested'),
        toRejoinStep(4011, 'attempt_started', { attempt: 3 }),
        toLifecycle(4500, 'connected', 'session-c'),
        toRejoinStep(4500, 'connected', { connectedBy: 'rejoin' }),
        toLifecycle(5000, 'close', 'session-c'),
        toLifecycle(5200, 'open', 'session-c')
    ]
};

function requireRecord(logs: PageLogs = LOGS) {
    return decodeEvidence(toEvidence(logs)).fold((issues) => {
        throw new Error(issues.join('\n'));
    }, (record) => record);
}

describe('the record of a severe-environment run', () => {
    it('has each stream due from its own first send, and each send with what became of it', () => {
        const [live, command] = requireRecord().streams;

        expect(live).toMatchObject({
            sender: 'publisher',
            kind: 'live',
            schedule: { startsAtEpochMs: at(-100), endsAtEpochMs: at(7900), intervalMs: 200 }
        });
        expect(live.offered.map(({ outcome }) => outcome)).toEqual([
            {
                kind: 'admitted',
                messageId: 'frame-1',
                admittedAtEpochMs: at(-96),
                deadlineAtEpochMs: at(900),
                resendsAfterReceiptTimeout: 0
            },
            { kind: 'not-admitted', reason: 'expired' }
        ]);
        expect(command.offered[1]).toEqual({
            sequence: 2,
            sentAtEpochMs: at(900),
            outcome: { kind: 'not-admitted', reason: 'no clock' }
        });
    });

    it('has a send its command gave up admitted when its page sent it later, and the arrival with it', () => {
        const late = { at: 1900, stream: 'commands', iteration: 3 } as const;
        const publisher = [
            ...LOGS.publisher,
            toSendResult(late, { ok: false, error: { message: 'timed out after 10000 ms' } }, 11_900),
            // The page connected at last, and its outbound runtime took the message in 8 ms before the wait ended.
            toOutboundAdmission(12_492, 'command-3', 'committed'),
            toSendCompleted(12_500, late, { msgId: 'command-3', status: 'queued' })
        ];
        const subscriber = [
            ...LOGS.subscriber,
            toArrival(12_700, { msgId: 'command-3', seq: 3, from: 'session-a', kind: 'command' })
        ];
        const record = requireRecord({ ...LOGS, publisher, subscriber });

        expect(record.streams[1].offered[2]).toEqual({
            sequence: 3,
            sentAtEpochMs: at(1900),
            outcome: {
                kind: 'admitted',
                messageId: 'command-3',
                admittedAtEpochMs: at(12_492),
                deadlineAtEpochMs: at(31_900),
                resendsAfterReceiptTimeout: 0
            }
        });
        expect(record.players[2].arrivals[1]).toMatchObject({ messageId: 'command-3', atEpochMs: at(12_700) });
    });

    it('has a send whose wait ended still submitted admitted when its page took it in after that, and only then', () => {
        const taken = { at: 1000, stream: 'commands', iteration: 3 } as const;
        const never = { at: 2000, stream: 'commands', iteration: 4 } as const;
        const publisher = [
            ...LOGS.publisher,
            toSendCompleted(6000, taken, { msgId: 'command-3', status: 'submitted' }),
            toSendResult(taken, { ok: true, value: { msgId: 'command-3', status: 'submitted' } }, 6001),
            toOutboundAdmission(6400, 'command-3', 'committed'),
            toSendCompleted(7000, never, { msgId: 'command-4', status: 'submitted' }),
            toSendResult(never, { ok: true, value: { msgId: 'command-4', status: 'submitted' } }, 7001),
            toOutboundAdmission(7400, 'command-4', 'conflict')
        ];
        const subscriber = [
            ...LOGS.subscriber,
            toArrival(6500, { msgId: 'command-3', seq: 3, from: 'session-a', kind: 'command' })
        ];
        const record = requireRecord({ ...LOGS, publisher, subscriber });

        expect(record.streams[1].offered.slice(2).map(({ outcome }) => outcome)).toEqual([
            {
                kind: 'admitted',
                messageId: 'command-3',
                admittedAtEpochMs: at(6400),
                deadlineAtEpochMs: at(31_000),
                resendsAfterReceiptTimeout: 0
            },
            { kind: 'not-admitted', reason: 'submitted' }
        ]);
        expect(record.players[2].arrivals).toHaveLength(2);
    });

    it('keeps what each page did with a message it did not hand over: a refusal with its reason, or nothing after it', () => {
        const subscriber = [
            ...LOGS.subscriber,
            toInboundAdmission(1200, 'command-1', { outcome: 'rejected', reason: 'expired' }),
            toInboundAdmission(1300, 'frame-b', { outcome: 'committed', reason: 'admitted' }),
            // Of the message that did arrive, at 50.
            toInboundAdmission(49, 'frame-1', { outcome: 'committed', reason: 'admitted' }),
            toRefusedCopy(1400, 'frame-1')
        ];
        const [, , player] = requireRecord({ ...LOGS, subscriber }).players;

        expect(player.refusals).toEqual([{ messageId: 'command-1', atEpochMs: at(1200), reason: 'expired' }]);
        expect(player.keptBack).toEqual([{ messageId: 'frame-b', atEpochMs: at(1300) }]);
        expect(player.refusedDuplicates).toEqual([{ messageId: 'frame-1', atEpochMs: at(1400) }]);
    });

    it('has the stalls as the relays applied them', () => {
        const stalls = [{ startsAtEpochMs: at(2500), endsAtEpochMs: at(3000) }];

        expect(decodeEvidence(toEvidence(LOGS, { stalls })).right?.stalls).toEqual(stalls);
    });

    it('counts the resends an ended receipt wait made, not its copies to several peers and not a peer\'s repair', () => {
        expect(requireRecord().streams[1].offered[0].outcome).toMatchObject({ resendsAfterReceiptTimeout: 2 });
    });

    it('names each arrival by its message, and leaves out the server\'s echo of a player\'s own', () => {
        const [, joining, subscriber] = requireRecord().players;

        expect(joining.arrivals).toEqual([
            { messageId: 'command-1', sender: 'publisher', kind: 'command', sequence: 1, atEpochMs: at(30) }
        ]);
        expect(joining.refusedDuplicates).toEqual([{ messageId: 'command-1', atEpochMs: at(3100) }]);
        expect(subscriber.arrivals).toHaveLength(1);
    });

    it('tells a page that gave up and was asked back from a socket that opened again by itself', () => {
        const [, , subscriber] = requireRecord().players;

        expect(subscriber.connected).toEqual([
            { startsAtEpochMs: at(-800), endsAtEpochMs: at(2500) },
            { startsAtEpochMs: at(4500), endsAtEpochMs: at(5000) },
            { startsAtEpochMs: at(5200), endsAtEpochMs: at(40_000) }
        ]);
        expect(subscriber.disconnections).toEqual([
            {
                atEpochMs: at(2500),
                reason: 'server-clock-ended: expired',
                attempts: 2,
                gaveUpAtEpochMs: at(2700),
                triggeredAtEpochMs: at(4010),
                back: { atEpochMs: at(4500), by: 'trigger' }
            },
            {
                atEpochMs: at(5000),
                reason: 'socket close 1006',
                attempts: 0,
                gaveUpAtEpochMs: undefined,
                triggeredAtEpochMs: undefined,
                back: { atEpochMs: at(5200), by: 'itself' }
            }
        ]);
    });

    it('says a send brought the page back when the page says an operation did', () => {
        const subscriber = LOGS.subscriber.map((event) =>
            event.topic.endsWith('rejoin.connected') ? toRejoinStep(4500, 'connected', { connectedBy: 'operation' }) : event
        );
        expect(requireRecord({ ...LOGS, subscriber }).players[2].disconnections[0].back?.by).toBe('send');
    });

    it('keeps a failed reading of the room apart from one that does not list the player', () => {
        const record = decodeEvidence(toEvidence(LOGS, {
            roomReadings: [
                { atEpochMs: at(500), answer: Either.ofRight(['session-a']) },
                { atEpochMs: at(1500), answer: Either.ofLeft('HTTP 429') }
            ]
        })).right;

        expect(record?.players.map(({ listedReadings }) => listedReadings.map(({ answer }) => answer))).toEqual([
            ['listed', 'failed'],
            ['not-listed', 'failed'],
            ['not-listed', 'failed']
        ]);
    });

    it('is refused with every arrival that is no admitted message of another player', () => {
        const strays = [
            toArrival(60, { msgId: 'unknown', seq: 1, from: 'session-a', kind: 'frame' }),
            toArrival(61, { msgId: 'frame-1', seq: 2, from: 'session-a', kind: 'frame' }),
            toArrival(62, { msgId: 'frame-1', seq: 1, from: 'session-b', kind: 'frame' }),
            toArrival(63, { msgId: 'frame-2', seq: 2, from: 'session-a', kind: 'frame' }),
            toRefusedCopy(64, 'unknown'),
            toInboundAdmission(65, 'unknown', { outcome: 'rejected', reason: 'expired' })
        ];
        const refused = decodeEvidence(toEvidence({ ...LOGS, subscriber: [...LOGS.subscriber, ...strays] }));

        expect(refused.left).toHaveLength(strays.length);
    });

    it('is refused when two sends returned one message id', () => {
        const publisher = [...LOGS.publisher, ...toAdmittedSend({ at: 1100, stream: 'frames', iteration: 3 }, 'frame-1')];

        expect(decodeEvidence(toEvidence({ ...LOGS, publisher })).left)
            .toContain('two sends of the run returned one message id');
    });

    it('is refused when a stream ended before the recovery phase did', () => {
        const evidence = toEvidence(LOGS);
        // The publisher's streams, of 8,000 ms, end at 7,900 and 7,910, and the other's at 8,000 and 8,010.
        const recovery = { startsAtEpochMs: at(4000), endsAtEpochMs: at(8000) };

        expect(decodeEvidence({ ...evidence, phases: { ...evidence.phases, recovery } }).left).toEqual([
            'the live stream of publisher ended before the recovery phase did',
            'the command stream of publisher ended before the recovery phase did'
        ]);
    });

    it('is refused when a page\'s log lacks an event', () => {
        const evidence = toEvidence(LOGS);

        expect(decodeEvidence({ ...evidence, eventRows: evidence.eventRows.slice(1) }).left)
            .toEqual([expect.stringContaining('lacks 1 of')]);
    });

    it('is refused with each thing the pages did not state: a deadline, work batches, and one session', () => {
        const refused = decodeEvidence(toEvidence({
            publisher: LOGS.publisher.filter(({ topic }) => !topic.endsWith('outbound_diagnostics')),
            'joining-publisher': LOGS['joining-publisher'].filter(({ topic }) => !topic.endsWith('send_completed')),
            subscriber: [...LOGS.subscriber, toLifecycle(5300, 'connected', 'session-d')]
        }));

        const issues = refused.left?.join('\n') ?? '';
        expect(issues).toContain('publisher recorded no outbound work batch');
        expect(issues).toContain('states no deadline for frame-b');
        expect(issues).toContain('states no deadline for command-b');
        expect(issues).toContain('subscriber had 2 sessions');
    });

    it('is refused when a page\'s recipe failed or never ended', () => {
        const evidence = toEvidence(LOGS);
        const eventRows = evidence.eventRows.filter((row) =>
            !(JSON.stringify(row).includes('recipe.run') && JSON.stringify(row).includes('"agentId":"subscriber"'))
        );

        expect(decodeEvidence({ ...evidence, eventRows }).left)
            .toEqual(['the recipe of subscriber did not end']);
    });

    it('is refused when the phases leave a gap', () => {
        const evidence = toEvidence(LOGS);
        const bad = { startsAtEpochMs: at(2100), endsAtEpochMs: at(4000) };

        expect(decodeEvidence({ ...evidence, phases: { ...evidence.phases, bad } }).left)
            .toEqual(['the phases do not follow each other without a gap']);
    });
});
