import type { ALInboundRuntimeDiagnosticsSink } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import type { ALOutboundRuntimeDiagnosticsSink } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    createPassThroughALStorageEventSink,
    type ALStorageEventSink
} from '@shared/alm/storage/al-storage-event.ts';
import {
    createPassThroughIndexedDbOperationObserver,
    type IndexedDbOperationObserver
} from '@shared/persistence/indexed-db-operation-observer.ts';
import { IndexedDbTransactionTimings } from '@shared/persistence/indexed-db-transaction-timings.ts';
import {
    createPassThroughGroupStateSnapshotChangeSink,
    type GroupStateSnapshotChangeSink
} from '@shared/repository/group-state-snapshot-change-sink.ts';
import {
    createPassThroughTransportFaultPort,
    createPassThroughWebSocketSubmissionReadinessFaultPort,
    type TransportFaultPort,
    type WebSocketSubmissionReadinessFaultPort
} from '@shared/transport-faults/transport-fault-port.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';

import type { BrowserServerClockSession } from './server-clock/browser-server-clock-session.ts';

export interface RallarDiagnosticsPortsInput {
    /** Whether the connect times its AL databases' transactions, which costs a listener on each: off for products. */
    readonly recordIndexedDbTransactions: boolean;
    readonly submissionReadinessFaultPort?: WebSocketSubmissionReadinessFaultPort;
    readonly transportFaultPort?: TransportFaultPort;
    readonly indexedDbOperationObserver?: IndexedDbOperationObserver;
    readonly outboundDiagnostics?: ALOutboundRuntimeDiagnosticsSink;
    readonly inboundDiagnostics?: ALInboundRuntimeDiagnosticsSink;
    readonly storage?: ALStorageEventSink;
    readonly signalingDiagnostics?: RtcSignalingDiagnostics['record'];
    /** Where the connect's group cache hands each raw change of what it holds. */
    readonly groupStateDiagnostics?: GroupStateSnapshotChangeSink;
    readonly serverClockDiagnostics?: BrowserServerClockSession.RenewalFailureSink;
}

export interface RallarDiagnosticsPorts {
    readonly submissionReadinessFaultPort: WebSocketSubmissionReadinessFaultPort;
    readonly transportFaultPort: TransportFaultPort;
    readonly indexedDbOperationObserver: IndexedDbOperationObserver;
    readonly outboundDiagnostics: ALOutboundRuntimeDiagnosticsSink;
    /**
     * The connect's one recorder of its AL databases' transactions, exactly when the page asked to record them, whose
     * control admissions, repair commits and durable drains state their windows; undefined otherwise, so such a page
     * wraps no database and listens to no transaction.
     */
    readonly transactionTimings: IndexedDbTransactionTimings | undefined;
    readonly inboundDiagnostics: ALInboundRuntimeDiagnosticsSink;
    readonly storage: ALStorageEventSink;
    readonly signalingDiagnostics?: RtcSignalingDiagnostics['record'];
    readonly groupStateDiagnostics: GroupStateSnapshotChangeSink;
    readonly serverClockDiagnostics: BrowserServerClockSession.RenewalFailureSink;
}

/** The transactions a recorder keeps: enough for a step's window while four receive lanes list every 3 s. */
const INDEXED_DB_TRANSACTION_TIMING_CAPACITY = 4_096;

export function createPassThroughALOutboundRuntimeDiagnosticsSink(): ALOutboundRuntimeDiagnosticsSink {
    return () => {};
}

export function createPassThroughALInboundRuntimeDiagnosticsSink(): ALInboundRuntimeDiagnosticsSink {
    return () => {};
}

export function toRallarDiagnosticsPorts(
    input: RallarDiagnosticsPortsInput | undefined
): RallarDiagnosticsPorts {
    return {
        submissionReadinessFaultPort: input?.submissionReadinessFaultPort ??
            createPassThroughWebSocketSubmissionReadinessFaultPort(),
        transportFaultPort: input?.transportFaultPort ?? createPassThroughTransportFaultPort(),
        indexedDbOperationObserver: input?.indexedDbOperationObserver ??
            createPassThroughIndexedDbOperationObserver(),
        outboundDiagnostics: input?.outboundDiagnostics ?? createPassThroughALOutboundRuntimeDiagnosticsSink(),
        transactionTimings: input?.recordIndexedDbTransactions !== true
            ? undefined
            : new IndexedDbTransactionTimings({
                // Monotonic and readable from the first transaction, before the server clock is acquired: each window
                // is placed on it from the clock of its own event's times.
                nowMs: () => performance.now(),
                capacity: INDEXED_DB_TRANSACTION_TIMING_CAPACITY
            }),
        inboundDiagnostics: input?.inboundDiagnostics ?? createPassThroughALInboundRuntimeDiagnosticsSink(),
        storage: input?.storage ?? createPassThroughALStorageEventSink(),
        signalingDiagnostics: input?.signalingDiagnostics,
        groupStateDiagnostics: input?.groupStateDiagnostics ?? createPassThroughGroupStateSnapshotChangeSink(),
        serverClockDiagnostics: input?.serverClockDiagnostics ?? (() => {})
    };
}
