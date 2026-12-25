import { describe, expect, it } from 'vitest';

import { Either } from '@shared/resilience/Either.ts';

import {
    at,
    decodeEvidence,
    toAdmittedSend,
    toArrival,
    toEvidence,
    toLifecycle,
    toRefusedCopy,
    toRejoinStep,
    toSendResult,
    toWorkBatch,
    type PageLogs
} from './alm-severe-page-log.ts';

/** The publisher's command 1, sent again after two ended waits, one of them to two peers. */
const RESENDS = [
    'send:command-1:immediate:initial:0:print',
    'send:command-1:immediate:initial:1:print',
    `send:command-1:immediate:${encodeURIComponent('first-hop:command-1:1:1800000003000')}:0:print`,
    `send:command-1:immediate:${encodeURIComponent('repair-hint:command-1:ack-timeout:2:1800000005000')}:0:print`,
    `send:command-1:immediate:${encodeURIComponent('repair-hint:command-1:ack-timeout:2:1800000005000')}:1:print`,
    `send:command-1:immediate:${encodeURIComponent('repair-hint:command-1:session-b:1:2')}:0:print`
];

const LOGS: PageLogs = {
    publisher: [
        toLifecycle(-1000, 'connected', 'session-a'),
        ...toAdmittedSend({ at: -100, stream: 'frames', iteration: 1 }, 'frame-1'),
        ...toAdmittedSend({ at: -90, stream: 'commands', iteration: 1 }, 'command-1'),
        toWorkBatch(100, RESENDS),
        toSendResult({ at: 900, stream: 'commands', iteration: 2 }, { ok: false, error: { message: 'no clock' } }),
        toSendResult({ at: 1000, stream: 'frames', iteration: 2 }, { ok: true, value: { msgId: 'frame-2', status: 'expired' } })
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
            { kind: 'admitted', messageId: 'frame-1', deadlineAtEpochMs: at(900), resendsAfterReceiptTimeout: 0 },
            { kind: 'not-admitted', reason: 'expired' }
        ]);
        expect(command.offered[1]).toEqual({
            sequence: 2,
            sentAtEpochMs: at(900),
            outcome: { kind: 'not-admitted', reason: 'no clock' }
        });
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
            toRefusedCopy(64, 'unknown')
        ];
        const refused = decodeEvidence(toEvidence({ ...LOGS, subscriber: [...LOGS.subscriber, ...strays] }));

        expect(refused.left).toHaveLength(strays.length);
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
