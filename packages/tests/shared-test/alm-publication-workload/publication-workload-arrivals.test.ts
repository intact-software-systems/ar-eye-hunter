import { describe, expect, it } from 'vitest';

import {
    decodePublicationWorkloadArrivals,
    resolvePublicationWorkloadArrivalRows
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/decode-publication-workload-arrivals.ts';

import { toArrivalRow } from './publication-workload-arrival-rows.ts';

const PUBLISHER_SESSION = 'session-Em5EigYMegFtGvU3lZ6BgnXS';

const FIRST_COPY = toArrivalRow({
    agentId: 'controller-02',
    senderId: PUBLISHER_SESSION,
    seq: 1,
    sentAtEpochMs: 1_795_981_271_040,
    atEpochMs: 1_795_981_271_053
});

const WS_COPY = toArrivalRow({
    agentId: 'controller-02',
    senderId: PUBLISHER_SESSION,
    seq: 2,
    sentAtEpochMs: 1_795_981_271_548,
    atEpochMs: 1_795_981_271_571,
    carrier: 'ws'
});

/** A command result the recorder wrote for the same agent: another topic. */
const COMMAND_RESULT_ROW = {
    kind: 'rtc-diagnostic',
    name: 'event-12',
    status: 'event',
    transport: 'control',
    action: 'health',
    agentId: 'controller-02',
    atEpochMs: 1_795_981_265_256,
    value: { kind: 'result', topic: 'rallar.bb.command.result', commandId: 'publication-workload-subscriber-sign-in' }
};

describe('resolvePublicationWorkloadArrivalRows', () => {
    it('keeps the agent\'s frame copies over either carrier, and leaves another agent\'s, another type\'s and every other topic\'s rows', () => {
        const rows = [
            COMMAND_RESULT_ROW,
            FIRST_COPY,
            toArrivalRow({ agentId: 'controller-03', senderId: PUBLISHER_SESSION, seq: 1, sentAtEpochMs: 1, atEpochMs: 2 }),
            toArrivalRow({ agentId: 'controller-02', senderId: PUBLISHER_SESSION, seq: 1, sentAtEpochMs: 1, atEpochMs: 2, typeId: 'room.other' }),
            WS_COPY,
            'a row that is no record'
        ];

        expect(resolvePublicationWorkloadArrivalRows(rows, 'controller-02')).toEqual([FIRST_COPY, WS_COPY]);
    });
});

describe('decodePublicationWorkloadArrivals', () => {
    it('reads each copy\'s sender, sequence number, stamp and the clock of its page\'s log', () => {
        expect(decodePublicationWorkloadArrivals([FIRST_COPY, WS_COPY], '$.arrivals').right).toEqual([
            { senderId: PUBLISHER_SESSION, seq: 1, sentAtEpochMs: 1_795_981_271_040, atEpochMs: 1_795_981_271_053 },
            { senderId: PUBLISHER_SESSION, seq: 2, sentAtEpochMs: 1_795_981_271_548, atEpochMs: 1_795_981_271_571 }
        ]);
    });

    it('names every field of every row it cannot read, under the row\'s place', () => {
        // No clock, no sender, sequence number 0 and an unresolved stamp.
        const broken = {
            ...toArrivalRow({ agentId: 'controller-02', senderId: '', seq: 0, sentAtEpochMs: '{loop.atEpochMs}', atEpochMs: 0 }),
            atEpochMs: 'late'
        };

        const decoded = decodePublicationWorkloadArrivals([FIRST_COPY, broken, 7], '$.rooms[0].subscribers[1].arrivals');

        expect(decoded.right).toBeUndefined();
        expect(decoded.left?.map((issue) => issue.slice(0, issue.indexOf(' ')))).toEqual([
            '$.rooms[0].subscribers[1].arrivals[1].atEpochMs',
            '$.rooms[0].subscribers[1].arrivals[1].value.payload.senderId',
            '$.rooms[0].subscribers[1].arrivals[1].value.payload.data.payload.seq',
            '$.rooms[0].subscribers[1].arrivals[1].value.payload.data.payload.sentAtEpochMs',
            '$.rooms[0].subscribers[1].arrivals[2].atEpochMs',
            '$.rooms[0].subscribers[1].arrivals[2].value.payload.senderId',
            '$.rooms[0].subscribers[1].arrivals[2].value.payload.data.payload.seq',
            '$.rooms[0].subscribers[1].arrivals[2].value.payload.data.payload.sentAtEpochMs'
        ]);
    });
});
