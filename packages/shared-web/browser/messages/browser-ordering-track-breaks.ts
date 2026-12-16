import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { AL_INBOUND_MAX_ORDERING_TRACKS } from '@shared/alm/inbound/admission/evict-al-inbound-ordering-tracks-past-cap.ts';
import type {
    ALInboundRuntimeDiagnosticsEvent,
    ALInboundRuntimeDiagnosticsSink
} from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import type {
    ALInboundOrderingConversation,
    ALInboundOrderingTrackBreak
} from '@shared/alm/inbound/track-break/al-inbound-ordering-track-break.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/track-break/al-inbound-resync-required.ts';
import type { ALStorageEventSink } from '@shared/alm/storage/al-storage-event.ts';
import { AL_VOLATILE_SESSION_MAX_AGE_MS } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { toError } from '@shared/resilience/to-error.ts';

export type RallarOrderingTrackBreakListener = (trackBreak: ALInboundOrderingTrackBreak) => void;

type ALInboundOrderingSkipEvent = Extract<ALInboundRuntimeDiagnosticsEvent, { kind: 'ordering-skip'; }>;

export namespace BrowserOrderingTrackBreaks {
    export interface Input {
        readonly nowMs: () => number;
    }

    /** One connect's feed of its inbound runtimes, which states each break it tells on that connect's storage port. */
    export interface ConnectPort {
        readonly onOrderedAdmission: (msg: ALMessage) => void;
        readonly onResyncRequired: (resync: ALInboundResyncRequired) => void;
        /** The connect's diagnostics port: hears each skip, then hands every event to `wrapped`. */
        toDiagnosticsSink(wrapped: ALInboundRuntimeDiagnosticsSink): ALInboundRuntimeDiagnosticsSink;
    }
}

/**
 * The page's one way to hear that an ordered conversation broke (D1109): a skip, after which the session delivers on in
 * order, or a resynchronization, after which it cannot order the sender's messages. A skip names its track by key
 * alone, so the conversation is named from the copies the session admitted; a skip on a track no admission named yet,
 * as after a reload, is told with the next admitted copy of it. A resynchronization is told once per track while it
 * goes on resynchronizing, remembered for the session's age budget after its last one (D181); the sender's new epoch
 * is a new track. Each map keeps at most as many tracks as the receiver keeps ordering snapshots for (D191). Without a
 * listener nothing is told, and no skip or resynchronization is remembered.
 */
export class BrowserOrderingTrackBreaks {
    private readonly input: BrowserOrderingTrackBreaks.Input;
    private readonly listeners = new Set<RallarOrderingTrackBreakListener>();
    private readonly conversations = createTrackMemory<ALInboundOrderingConversation>();
    private readonly unnamedSkips = createTrackMemory<readonly ALInboundOrderingSkipEvent[]>();
    private readonly resynchronizedTracks = createTrackMemory<true>();

    constructor(input: BrowserOrderingTrackBreaks.Input) {
        this.input = input;
    }

    onOrderingTrackBreak(listener: RallarOrderingTrackBreakListener): RallarUnsubscribe {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    bindConnect(storage: ALStorageEventSink): BrowserOrderingTrackBreaks.ConnectPort {
        return {
            onOrderedAdmission: (msg) => this.nameConversation(msg, storage),
            onResyncRequired: (resync) => this.reportResync(resync, storage),
            toDiagnosticsSink: (wrapped) => {
                const sink = (event: ALInboundRuntimeDiagnosticsEvent): void => {
                    if (event.kind === 'ordering-skip') {
                        this.reportSkip(event, storage);
                    }
                    wrapped(event);
                };
                return wrapped.acknowledgementCapture === undefined
                    ? sink
                    : Object.assign(sink, { acknowledgementCapture: wrapped.acknowledgementCapture });
            }
        };
    }

    private nameConversation(msg: ALMessage, storage: ALStorageEventSink): void {
        const trackKey = toALOrderingTrackKey(msg);
        const orderingKey = msg.ordering?.orderingKey;
        if (trackKey === undefined || orderingKey === undefined) {
            return;
        }
        const conversation = { orderingKey, senderId: msg.id.senderId, epoch: msg.ordering?.epoch ?? 0 };
        this.conversations.acceptAt({ key: trackKey, value: conversation, nowEpochMs: this.input.nowMs() });
        for (const skip of this.unnamedSkips.take(trackKey) ?? []) {
            this.tell(toSkipped(skip, conversation), storage);
        }
    }

    private reportSkip(skip: ALInboundOrderingSkipEvent, storage: ALStorageEventSink): void {
        if (this.listeners.size === 0) {
            return;
        }
        const nowMs = this.input.nowMs();
        const conversation = this.conversations.readAt(skip.trackKey, nowMs);
        if (conversation !== undefined) {
            this.tell(toSkipped(skip, conversation), storage);
            return;
        }
        const unnamed = this.unnamedSkips.readAt(skip.trackKey, nowMs) ?? [];
        this.unnamedSkips.acceptAt({ key: skip.trackKey, value: [...unnamed, skip], nowEpochMs: nowMs });
    }

    private reportResync(resync: ALInboundResyncRequired, storage: ALStorageEventSink): void {
        // A resynchronization's message is ordered, so its track is always named; the undefined branch is the type's.
        const trackKey = toALOrderingTrackKey(resync.msg);
        if (this.listeners.size === 0 || trackKey === undefined) {
            return;
        }
        const nowMs = this.input.nowMs();
        const told = this.resynchronizedTracks.readAt(trackKey, nowMs) !== undefined;
        this.resynchronizedTracks.acceptAt({ key: trackKey, value: true, nowEpochMs: nowMs });
        if (!told) {
            this.tell({ kind: 'resync-required', ...resync.cursor }, storage);
        }
    }

    /** A listener's failure is the application's; the runtime that reported the break keeps its own work. */
    private tell(trackBreak: ALInboundOrderingTrackBreak, storage: ALStorageEventSink): void {
        if (this.listeners.size === 0) {
            return;
        }
        for (const listener of [...this.listeners]) {
            try {
                listener(trackBreak);
            }
            catch (error) {
                console.error('An ordering track break listener failed', toError(error));
            }
        }
        storage({ kind: 'ordering-track-break-reported', trackBreak });
    }
}

function createTrackMemory<V>(): LatestRepository<string, V> {
    return new LatestRepository<string, V>({
        ttlMs: AL_VOLATILE_SESSION_MAX_AGE_MS,
        maxEntries: AL_INBOUND_MAX_ORDERING_TRACKS
    });
}

function toSkipped(
    skip: ALInboundOrderingSkipEvent,
    conversation: ALInboundOrderingConversation
): ALInboundOrderingTrackBreak {
    return {
        kind: 'skipped',
        ...conversation,
        fromSeq: skip.fromSeq,
        throughSeq: skip.throughSeq,
        reason: skip.reason,
        carrier: skip.carrier
    };
}
