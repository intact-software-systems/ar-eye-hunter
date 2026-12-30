import type { BlackBoxRallarEvent } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-operation-contracts.ts';
import type { BlackBoxRallarRuntime } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime-contract.ts';
import type { RallarMessagePayload } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarOperationOptions } from '@shared-web/browser/rallar-operation-options.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { OwnAddressCheck } from '../own-addresses/create-own-address-check.ts';

import type { RallarBlackBoxRoutineBrowserDiagnostics } from '../../black-box-runner/fixtures/browser-diagnostics-recording.ts';
import type { WaitForLayout } from '../barrier/wait-for-layout.ts';
import type {
    RallarBlackBoxRtcCaptureSupport,
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecord,
    RallarBlackBoxTestRuntime,
    RallarBlackBoxTestTransport
} from '../rallar-black-box-test-contracts.ts';
import type { CreateRallarBlackBoxTestRuntimeOptions } from '../runtime/create-rallar-black-box-test-runtime.ts';

export type RallarBlackBoxBrowserRallarTransport = Extract<
    RallarBlackBoxTestTransport,
    'realtime' | 'messages.rtc' | 'messages.ws'
>;

export interface RallarBlackBoxBrowserRallarConnectionConfig {
    readonly connection: string;
    readonly actor?: string;
    readonly peerId?: string;
    readonly remotePeerId?: string;
    readonly roomId?: string;
    readonly roomRef?: RallarBlackBoxTestRecord;
    readonly rallar: RallarBlackBoxTestRecord;
}

/** A provider result is untrusted page output; an owner decodes a result before reading or recording it. */
export type RallarBlackBoxBrowserRallarRuntimeMethod = (input: RallarBlackBoxTestRecord) => Promise<unknown>;

export interface RallarBlackBoxBrowserRallarCrdtRuntime {
    readonly open: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly apply: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly read: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly sync: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly health: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly wait: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly undo: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly redo: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly close: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly destroy: RallarBlackBoxBrowserRallarRuntimeMethod;
}

export interface RallarBlackBoxBrowserRallarFormationRuntime {
    readonly command: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly readiness: RallarBlackBoxBrowserRallarRuntimeMethod;
}

export interface RallarBlackBoxBrowserRallarRoomsRuntime {
    readonly leave: RallarBlackBoxBrowserRallarRuntimeMethod;
}

export interface RallarBlackBoxBrowserRallarDirectorRuntime {
    readonly appoint: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly resign: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly status: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly relayStart: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly intent: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly syncRequest: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly relayStop: RallarBlackBoxBrowserRallarRuntimeMethod;
}

export interface RallarBlackBoxBrowserRoomRefreshOptions {
    /** `when-absent`: a room snapshot already in the store is kept current by state sync, so nothing is read. */
    readonly refresh: 'always' | 'when-absent';
    readonly signal?: AbortSignal;
    readonly timeoutMs: number;
}

/** A provider may omit a feature it does not run; the adapter then refuses the commands of that feature. */
export interface RallarBlackBoxBrowserRallarRuntime {
    /** The injected implementation owner declares build support; omission certifies no capture implementation. */
    readonly rtcCaptureSupport?: RallarBlackBoxRtcCaptureSupport;
    authenticate(config: RallarBlackBoxBrowserRallarConnectionConfig): Promise<unknown>;
    connect(config: RallarBlackBoxBrowserRallarConnectionConfig): Promise<unknown>;
    /** The deadline bounds admission. The signal cancels pending work when the owning command stops. */
    send(
        input: RallarMessagePayload,
        deadlineEpochMs?: number,
        signal?: AbortSignal,
        waitForLayout?: WaitForLayout
    ): Promise<unknown>;
    sendWs?(
        input: RallarMessagePayload,
        capture?: Pick<RallarOperationOptions, 'rtcCaptureMode' | 'rtcCaptureContext'>
    ): Promise<unknown>;
    sendMessage: RallarBlackBoxBrowserRallarRuntimeMethod;
    observeDelivery: RallarBlackBoxBrowserRallarRuntimeMethod;
    cancelDelivery: RallarBlackBoxBrowserRallarRuntimeMethod;
    readReceipts: RallarBlackBoxBrowserRallarRuntimeMethod;
    submitControl: RallarBlackBoxBrowserRallarRuntimeMethod;
    injectFault: RallarBlackBoxBrowserRallarRuntimeMethod;
    readStorageCounters: RallarBlackBoxBrowserRallarRuntimeMethod;
    awaitReply: RallarBlackBoxBrowserRallarRuntimeMethod;
    reply: RallarBlackBoxBrowserRallarRuntimeMethod;
    subscribeTopic: RallarBlackBoxBrowserRallarRuntimeMethod;
    unsubscribeTopic: RallarBlackBoxBrowserRallarRuntimeMethod;
    readTopicSubscriptions: RallarBlackBoxBrowserRallarRuntimeMethod;
    /** The page's session ledger report, read for every stats with page readings; `undefined` before the page connects. */
    readAlmUsage(): Promise<unknown>;
    /** The page's congestion counters, read beside its ledger report; `undefined` before the page connects. */
    readCongestionCounters(): Promise<unknown>;
    /** How the page reaches each RTC peer, read beside its ledger report; `undefined` before the page connects. */
    readRtcPaths(): Promise<unknown>;
    refreshRoom(options: RallarBlackBoxBrowserRoomRefreshOptions): Promise<unknown>;
    waitForRoom: BlackBoxRallarRuntime['waitForRoom'];
    readonly crdt?: RallarBlackBoxBrowserRallarCrdtRuntime;
    readonly director?: RallarBlackBoxBrowserRallarDirectorRuntime;
    readonly formation?: RallarBlackBoxBrowserRallarFormationRuntime;
    readonly rooms?: RallarBlackBoxBrowserRallarRoomsRuntime;
    close(): Promise<unknown>;
    health(input?: RallarBlackBoxTestRecord): Promise<unknown>;
}

/** Each field appears only when the forwarded page event carries it. */
export interface RallarBlackBoxBrowserRallarEvent {
    readonly kind?: 'diagnostic' | 'message' | 'close';
    /** Producer-certified routine progress with no failure or functional evidence; absence is unclassified. */
    readonly routineBrowserDiagnostic?: true;
    readonly topic?: string;
    readonly connection?: string;
    readonly actor?: string;
    readonly transport?: RallarBlackBoxTestTransport;
    readonly severity?: 'debug' | 'info' | 'warning' | 'error';
    readonly atEpochMs?: number;
    readonly roomId?: string;
    readonly roomRef?: RallarBlackBoxTestRecord;
    readonly scope?: RallarBlackBoxTestRecord;
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly laneId?: string;
    readonly peerId?: string;
    readonly remotePeerId?: string;
    readonly senderId?: string;
    readonly typeId?: string;
    readonly topicId?: string;
    readonly contextId?: string;
    readonly resourceId?: string;
    readonly data?: unknown;
    readonly error?: BlackBoxRallarEvent['error'];
}

export type RallarBlackBoxBrowserWebSocketData = string | ArrayBuffer | ArrayBufferView | Blob;

/** Each field is present only on the DOM event kinds that carry it; `type` keeps a DOM Event assignable. */
export interface RallarBlackBoxBrowserWebSocketEvent {
    readonly type?: string;
    readonly data?: string | ArrayBuffer | Blob;
    readonly code?: number;
    readonly reason?: string;
    readonly wasClean?: boolean;
}

export type RallarBlackBoxBrowserWebSocketListener = (event: RallarBlackBoxBrowserWebSocketEvent) => void;

export interface RallarBlackBoxBrowserWebSocket {
    readonly readyState?: number;
    readonly protocol?: string;
    readonly url?: string;
    readonly bufferedAmount?: number;
    send(data: RallarBlackBoxBrowserWebSocketData): void;
    close(code?: number, reason?: string): void;
    addEventListener?: (type: string, listener: RallarBlackBoxBrowserWebSocketListener) => void;
    removeEventListener?: (type: string, listener: RallarBlackBoxBrowserWebSocketListener) => void;
    onopen?: RallarBlackBoxBrowserWebSocketListener | null;
    onmessage?: RallarBlackBoxBrowserWebSocketListener | null;
    onclose?: RallarBlackBoxBrowserWebSocketListener | null;
    onerror?: RallarBlackBoxBrowserWebSocketListener | null;
}

export type RallarBlackBoxBrowserWebSocketFactory = (
    url: string,
    protocols?: string | readonly string[]
) => RallarBlackBoxBrowserWebSocket;

export type RallarBlackBoxBrowserTestRuntime =
    & RallarBlackBoxTestRuntime
    & Readonly<{
        receiveRallarBrowserEvent(event: RallarBlackBoxBrowserRallarEvent): void;
    }>;

export type CreateRallarBlackBoxBrowserTestRuntimeOptions =
    & Omit<
        CreateRallarBlackBoxTestRuntimeOptions,
        | 'commandRunner'
        | 'cleanup'
        | 'validateControlServerConfig'
        | 'readAlmUsage'
        | 'readCongestionCounters'
        | 'readRtcPaths'
    >
    & Readonly<{
        /** Omission records all diagnostics; the resolved selection is fixed for the adapter lifetime. */
        routineBrowserDiagnostics?: RallarBlackBoxRoutineBrowserDiagnostics;
        /** Omission reads what the page was built with and where it is served. */
        isOwnAddress?: OwnAddressCheck;
        rallarRuntime?: RallarBlackBoxBrowserRallarRuntime;
        fetch?: typeof fetch;
        webSocketFactory?: RallarBlackBoxBrowserWebSocketFactory;
        defaultWsOpenTimeoutMs?: number;
        defaultHttpBodyLimit?: number;
        /** The page's monotonic clock; omission reads `performance.now()`. */
        nowMonotonicMs?: () => number;
        readSession?: () => AuthSession | undefined;
        requestId?: () => string;
    }>;

export type CommandWithId =
    & RallarBlackBoxTestCommand
    & Readonly<{ commandId: string; }>;

export type RallarBlackBoxBrowserRallarCrdtMethod = keyof RallarBlackBoxBrowserRallarCrdtRuntime;

export type RallarBlackBoxBrowserRallarDirectorMethod = keyof RallarBlackBoxBrowserRallarDirectorRuntime;

export interface WebSocketTicketResolution {
    readonly ticket: string;
    /** Present only when the ticket response names the session the ticket belongs to. */
    readonly sessionId?: string;
}
