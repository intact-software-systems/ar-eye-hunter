import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { BrowserOrderingTrackBreaks } from '@shared-web/browser/messages/browser-ordering-track-breaks.ts';
import { newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { AL_INBOUND_MAX_ORDERING_TRACKS } from '@shared/alm/inbound/admission/evict-al-inbound-ordering-tracks-past-cap.ts';
import type {
    ALInboundOrderingSkipReason,
    ALInboundRuntimeDiagnosticsEvent,
    ALInboundRuntimeDiagnosticsSink
} from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { ALInboundAcknowledgementEvidence } from '@shared/alm/inbound/control/al-inbound-acknowledgement-evidence.ts';
import type { ALInboundOrderingTrackBreak } from '@shared/alm/inbound/track-break/al-inbound-ordering-track-break.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/track-break/al-inbound-resync-required.ts';
import type { ALStorageEvent } from '@shared/alm/storage/al-storage-event.ts';
import { AL_VOLATILE_SESSION_MAX_AGE_MS } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { ALWorkBatchObservations } from '@shared/alm/work/al-work-batch-observations.ts';

interface OrderedCopyInput {
    readonly seq: number;
    readonly epoch?: number;
    /** Absent orders the copy on the one `chat` conversation. */
    readonly orderingKey?: string;
}

/** A copy whose ordering is stated, so the cursor reads it without asserting. */
type OrderedCopy = ALMessage & Readonly<{ ordering: Readonly<{ orderingKey: string; seq: number; epoch?: number; }>; }>;

function createOrderedCopy(input: OrderedCopyInput): OrderedCopy {
    const msg = newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'app.chat', resourceId: `message-${input.seq}`, contextId: 'room' },
            toPeerId: 'receiver',
            typeId: 'chat.message.v1',
            resource: { text: 'late' },
            options: { ttlMs: 60_000 }
        }
    );
    return {
        ...msg,
        ordering: {
            orderingKey: input.orderingKey ?? 'chat',
            seq: input.seq,
            ...(input.epoch === undefined ? {} : { epoch: input.epoch })
        }
    };
}

function toResync(msg: OrderedCopy): ALInboundResyncRequired {
    return {
        msg,
        cursor: {
            orderingKey: msg.ordering.orderingKey,
            senderId: msg.id.senderId,
            epoch: msg.ordering.epoch ?? 0,
            lastContiguousSeq: 1,
            expectedSeq: 2,
            observedSeq: msg.ordering.seq,
            carrier: 'rtc'
        }
    };
}

/** The skip the runtime states for `copy`'s track, by its key alone. */
function toSkip(copy: OrderedCopy, range: readonly [number, number], reason: ALInboundOrderingSkipReason = 'gave-up'): ALInboundRuntimeDiagnosticsEvent {
    return {
        kind: 'ordering-skip',
        workerId: 'worker-1',
        trackKey: toALOrderingTrackKey(copy)!,
        fromSeq: range[0],
        throughSeq: range[1],
        reason,
        carrier: 'rtc'
    };
}

const CHAT_SKIP: ALInboundOrderingTrackBreak = {
    kind: 'skipped',
    orderingKey: 'chat',
    senderId: 'sender',
    epoch: 0,
    fromSeq: 2,
    throughSeq: 3,
    reason: 'gave-up',
    carrier: 'rtc'
};

interface BreaksFixture {
    readonly breaks: BrowserOrderingTrackBreaks;
    readonly connect: BrowserOrderingTrackBreaks.ConnectPort;
    /** The connect's diagnostics port, as the inbound runtimes state on it. */
    readonly diagnostics: ALInboundRuntimeDiagnosticsSink;
    /** What reached the application's own diagnostics sink, in order. */
    readonly forwarded: ALInboundRuntimeDiagnosticsEvent[];
    readonly storage: ALStorageEvent[];
    /** Every break the listener was told of, in order. */
    readonly told: ALInboundOrderingTrackBreak[];
    readonly listen: () => () => void;
    /** Moves the breaks' clock forward. */
    readonly advance: (ms: number) => void;
}

function createBreaksFixture(): BreaksFixture {
    const storage: ALStorageEvent[] = [];
    const forwarded: ALInboundRuntimeDiagnosticsEvent[] = [];
    const told: ALInboundOrderingTrackBreak[] = [];
    let nowMs = 1_000;
    const breaks = new BrowserOrderingTrackBreaks({ nowMs: () => nowMs });
    const connect = breaks.bindConnect((event) => storage.push(event));
    return {
        breaks,
        connect,
        diagnostics: connect.toDiagnosticsSink((event) => forwarded.push(event)),
        forwarded,
        storage,
        told,
        listen: () => breaks.onOrderingTrackBreak((trackBreak) => told.push(trackBreak)),
        advance: (ms) => {
            nowMs += ms;
        }
    };
}

describe('the page\'s ordering track break listener: skips', () => {
    it('tells the listener of a skip on a conversation it admitted a copy of, once, and states it on the storage port', () => {
        const fixture = createBreaksFixture();
        fixture.listen();
        const first = createOrderedCopy({ seq: 1 });
        fixture.connect.onOrderedAdmission(first);

        fixture.diagnostics(toSkip(first, [2, 3]));

        expect(fixture.told).toEqual([CHAT_SKIP]);
        expect(fixture.storage).toEqual([{ kind: 'ordering-track-break-reported', trackBreak: CHAT_SKIP }]);
        // The black-box harness matches this event by `contains` on its serialised form, so its key order is a contract.
        expect(JSON.stringify(fixture.storage[0])).toBe(
            '{"kind":"ordering-track-break-reported","trackBreak":{"kind":"skipped","orderingKey":"chat","senderId":"sender","epoch":0,"fromSeq":2,"throughSeq":3,"reason":"gave-up","carrier":"rtc"}}'
        );
    });

    it('tells a skip with nothing following it, by the copies admitted before it', () => {
        const fixture = createBreaksFixture();
        fixture.listen();
        const held = createOrderedCopy({ seq: 3 });
        fixture.connect.onOrderedAdmission(held);

        fixture.diagnostics(toSkip(held, [3, 3], 'held-message-expired'));

        expect(fixture.told).toEqual([{ ...CHAT_SKIP, fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }]);
    });

    it('tells one skip once, whichever channels consume its conversation', () => {
        const fixture = createBreaksFixture();
        const first: ALInboundOrderingTrackBreak[] = [];
        const second: ALInboundOrderingTrackBreak[] = [];
        fixture.breaks.onOrderingTrackBreak((trackBreak) => first.push(trackBreak));
        fixture.breaks.onOrderingTrackBreak((trackBreak) => second.push(trackBreak));
        const copy = createOrderedCopy({ seq: 1 });
        fixture.connect.onOrderedAdmission(copy);

        fixture.diagnostics(toSkip(copy, [2, 3]));

        expect(first).toEqual([CHAT_SKIP]);
        expect(second).toEqual([CHAT_SKIP]);
        expect(fixture.storage).toHaveLength(1);
    });

    // After a reload the page holds no admission of the track a stored hold ends on, so the skip waits for its name.
    it('tells a skip on a conversation it has not named yet with the next copy of that conversation it admits', () => {
        const fixture = createBreaksFixture();
        fixture.listen();
        const named = createOrderedCopy({ seq: 4 });

        fixture.diagnostics(toSkip(named, [2, 3]));
        expect(fixture.told).toEqual([]);
        fixture.connect.onOrderedAdmission(createOrderedCopy({ seq: 4, orderingKey: 'other' }));
        expect(fixture.told).toEqual([]);
        fixture.connect.onOrderedAdmission(named);
        fixture.connect.onOrderedAdmission(createOrderedCopy({ seq: 5 }));

        expect(fixture.told).toEqual([CHAT_SKIP]);
    });

    it('tells nothing and states nothing without a listener, and a later listener hears no earlier skip', () => {
        const fixture = createBreaksFixture();
        const copy = createOrderedCopy({ seq: 1 });
        fixture.connect.onOrderedAdmission(copy);

        expect(() => fixture.diagnostics(toSkip(copy, [2, 3]))).not.toThrow();
        fixture.listen();
        fixture.connect.onOrderedAdmission(createOrderedCopy({ seq: 4 }));

        expect(fixture.told).toEqual([]);
        expect(fixture.storage).toEqual([]);
        expect(fixture.forwarded).toEqual([toSkip(copy, [2, 3])]);
    });

    it('tells an unsubscribed listener nothing more', () => {
        const fixture = createBreaksFixture();
        const unsubscribe = fixture.listen();
        const copy = createOrderedCopy({ seq: 1 });
        fixture.connect.onOrderedAdmission(copy);
        fixture.diagnostics(toSkip(copy, [2, 2]));

        unsubscribe();
        fixture.diagnostics(toSkip(copy, [5, 5]));

        expect(fixture.told).toEqual([{ ...CHAT_SKIP, throughSeq: 2 }]);
    });

    it('keeps a throwing listener from the runtime, tells the others, and states the break', () => {
        const fixture = createBreaksFixture();
        const reported: string[] = [];
        const failing = vi.spyOn(console, 'error').mockImplementation((message: string) => {
            reported.push(message);
        });
        fixture.breaks.onOrderingTrackBreak(() => {
            throw new Error('listener failed');
        });
        fixture.listen();
        const copy = createOrderedCopy({ seq: 1 });
        fixture.connect.onOrderedAdmission(copy);

        expect(() => fixture.diagnostics(toSkip(copy, [2, 3]))).not.toThrow();

        expect(fixture.told).toEqual([CHAT_SKIP]);
        expect(reported).toEqual(['An ordering track break listener failed']);
        expect(fixture.storage).toEqual([{ kind: 'ordering-track-break-reported', trackBreak: CHAT_SKIP }]);
        failing.mockRestore();
    });

    it('tells nothing of a planned omission, which the runtime states as a position, not a skip', () => {
        const fixture = createBreaksFixture();
        fixture.listen();
        const copy = createOrderedCopy({ seq: 3 });
        fixture.connect.onOrderedAdmission(copy);

        fixture.diagnostics({
            kind: 'ordering-position',
            workerId: 'worker-1',
            trackKey: toALOrderingTrackKey(copy)!,
            seq: 3,
            priorSeq: 1,
            status: 'omitted',
            carrier: 'ws',
            traceId: 'trace-1',
            corrId: 'corr-1'
        });

        expect(fixture.told).toEqual([]);
    });

    it('hands every event to the application\'s sink and keeps its acknowledgement capture', () => {
        const capture = { evidence: ALInboundAcknowledgementEvidence, batchObservations: ALWorkBatchObservations };
        const wrapped: ALInboundRuntimeDiagnosticsSink = Object.assign(() => {}, { acknowledgementCapture: capture });
        const connect = new BrowserOrderingTrackBreaks({ nowMs: () => 0 }).bindConnect(() => {});

        expect(connect.toDiagnosticsSink(wrapped).acknowledgementCapture).toBe(capture);
        expect(connect.toDiagnosticsSink(() => {}).acknowledgementCapture).toBeUndefined();
    });

    it('still tells a skip the application\'s sink throws on', () => {
        const told: ALInboundOrderingTrackBreak[] = [];
        const breaks = new BrowserOrderingTrackBreaks({ nowMs: () => 0 });
        breaks.onOrderingTrackBreak((trackBreak) => told.push(trackBreak));
        const connect = breaks.bindConnect(() => {});
        const copy = createOrderedCopy({ seq: 1 });
        connect.onOrderedAdmission(copy);

        expect(() =>
            connect.toDiagnosticsSink(() => {
                throw new Error('application sink failed');
            })(toSkip(copy, [2, 3]))
        ).toThrow('application sink failed');
        expect(told).toEqual([CHAT_SKIP]);
    });
});

describe('the page\'s ordering track break listener: resynchronizations', () => {
    it('tells the listener of a track that goes on resynchronizing once per break, and states it', () => {
        const fixture = createBreaksFixture();
        fixture.listen();
        const first = toResync(createOrderedCopy({ seq: 300 }));

        fixture.connect.onResyncRequired(first);
        fixture.connect.onResyncRequired(toResync(createOrderedCopy({ seq: 301 })));
        fixture.advance(AL_VOLATILE_SESSION_MAX_AGE_MS);
        fixture.connect.onResyncRequired(toResync(createOrderedCopy({ seq: 302 })));

        expect(fixture.told).toEqual([{ kind: 'resync-required', ...first.cursor }]);
        expect(fixture.storage).toEqual([{ kind: 'ordering-track-break-reported', trackBreak: { kind: 'resync-required', ...first.cursor } }]);
        expect(JSON.stringify(fixture.storage[0])).toBe(
            '{"kind":"ordering-track-break-reported","trackBreak":{"kind":"resync-required","orderingKey":"chat","senderId":"sender","epoch":0,"lastContiguousSeq":1,"expectedSeq":2,"observedSeq":300,"carrier":"rtc"}}'
        );
    });

    it('tells the sender\'s new epoch, which is a new track, again', () => {
        const fixture = createBreaksFixture();
        fixture.listen();
        const nextEpoch = toResync(createOrderedCopy({ seq: 300, epoch: 1 }));

        fixture.connect.onResyncRequired(toResync(createOrderedCopy({ seq: 300 })));
        fixture.connect.onResyncRequired(nextEpoch);
        fixture.connect.onResyncRequired(nextEpoch);

        expect(fixture.told.map((trackBreak) => trackBreak.epoch)).toEqual([0, 1]);
    });

    it('tells a track it has not seen resynchronize for the session age budget again', () => {
        const fixture = createBreaksFixture();
        fixture.listen();

        fixture.connect.onResyncRequired(toResync(createOrderedCopy({ seq: 300 })));
        fixture.advance(AL_VOLATILE_SESSION_MAX_AGE_MS + 1);
        fixture.connect.onResyncRequired(toResync(createOrderedCopy({ seq: 900 })));

        expect(fixture.told.map((trackBreak) => trackBreak.kind === 'resync-required' ? trackBreak.observedSeq : 0)).toEqual([300, 900]);
    });

    it('remembers at most the receiver\'s ordering-track cap, forgetting the first remembered first', () => {
        const fixture = createBreaksFixture();
        fixture.listen();
        const trackResync = (track: number) => toResync(createOrderedCopy({ seq: 300, orderingKey: `track-${track}` }));
        for (let track = 0; track <= AL_INBOUND_MAX_ORDERING_TRACKS; track += 1) {
            fixture.connect.onResyncRequired(trackResync(track));
        }

        fixture.connect.onResyncRequired(trackResync(AL_INBOUND_MAX_ORDERING_TRACKS));
        fixture.connect.onResyncRequired(trackResync(0));

        expect(fixture.told).toHaveLength(AL_INBOUND_MAX_ORDERING_TRACKS + 2);
        expect(fixture.told.at(-1)?.orderingKey).toBe('track-0');
    });

    it('remembers no resynchronization it told no listener of', () => {
        const fixture = createBreaksFixture();
        fixture.connect.onResyncRequired(toResync(createOrderedCopy({ seq: 300 })));
        fixture.listen();

        fixture.connect.onResyncRequired(toResync(createOrderedCopy({ seq: 301 })));

        expect(fixture.told.map((trackBreak) => trackBreak.kind === 'resync-required' ? trackBreak.observedSeq : 0)).toEqual([301]);
        expect(fixture.storage).toHaveLength(1);
    });
});
