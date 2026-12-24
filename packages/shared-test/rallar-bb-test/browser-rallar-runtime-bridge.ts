import type { BlackBoxRallarRuntime } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime-contract.ts';
import type { BlackBoxRallarRuntimeInstallationTarget } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime.ts';
import { decodeBlackBoxRallarConnectionConfig } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/decode-black-box-rallar-connection-config.ts';
import {
    decodeBlackBoxRallarFormationCommandInput,
    decodeBlackBoxRallarFormationRoom,
    type BlackBoxRallarFormationInputIssue
} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/formation/decode-black-box-rallar-formation-input.ts';
import { toRallarOperationOptions } from '@shared-web/browser/rallar-operation-options.ts';
import type { Either } from '@shared/resilience/Either.ts';

import type {
    RallarBlackBoxBrowserRallarDirectorRuntime,
    RallarBlackBoxBrowserRallarFormationRuntime,
    RallarBlackBoxBrowserRallarRuntime,
    RallarBlackBoxBrowserTestRuntime,
    RallarBlackBoxBrowserWebSocket,
    RallarBlackBoxBrowserWebSocketFactory
} from './browser/browser-command-contracts.ts';

let runtimeImportPromise: Promise<void> | undefined;

export function createSpaBrowserRallarRuntime(): RallarBlackBoxBrowserRallarRuntime {
    return {
        rtcCaptureSupport: Object.freeze({
            configurationVersion: 1,
            modes: Object.freeze(['off', 'signaling', 'native'] as const)
        }),
        authenticate: async (config) =>
            await (await readBrowserRallarRuntime()).authenticate(decodeBlackBoxRallarConnectionConfig(config)),
        connect: async (config) =>
            await (await readBrowserRallarRuntime()).connect(decodeBlackBoxRallarConnectionConfig(config)),
        send: async (...args) => await (await readBrowserRallarRuntime()).send(...args),
        sendWs: async (input, capture = {}) => {
            const captured = toRallarOperationOptions({
                rtcCaptureMode: capture.rtcCaptureMode,
                rtcCaptureContext: capture.rtcCaptureContext
            });
            return await (await readBrowserRallarRuntime()).sendWs(input, captured);
        },
        sendMessage: async (input) => await (await readBrowserRallarRuntime()).sendMessage(input),
        observeDelivery: async (input) => await (await readBrowserRallarRuntime()).observeDelivery(input),
        cancelDelivery: async (input) => await (await readBrowserRallarRuntime()).cancelDelivery(input),
        readReceipts: async (input) => await (await readBrowserRallarRuntime()).readReceipts(input),
        submitControl: async (input) => await (await readBrowserRallarRuntime()).submitControl(input),
        injectFault: async (input) => await (await readBrowserRallarRuntime()).injectFault(input),
        readStorageCounters: async (input) => await (await readBrowserRallarRuntime()).readStorageCounters(input),
        awaitReply: async (input) => await (await readBrowserRallarRuntime()).awaitReply(input),
        reply: async (input) => await (await readBrowserRallarRuntime()).reply(input),
        subscribeTopic: async (input) => await (await readBrowserRallarRuntime()).subscribeTopic(input),
        unsubscribeTopic: async (input) => await (await readBrowserRallarRuntime()).unsubscribeTopic(input),
        readTopicSubscriptions: async (input) => await (await readBrowserRallarRuntime()).readTopicSubscriptions(input),
        readAlmUsage: async () => await readBrowserWindow().__blackBoxRallar?.readAlmUsage(),
        readCongestionCounters: async () => await readBrowserWindow().__blackBoxRallar?.readCongestionCounters(),
        readRtcPaths: async () => await readBrowserWindow().__blackBoxRallar?.readRtcPaths(),
        refreshRoom: async (options) => await (await readBrowserRallarRuntime()).refreshRoom(options),
        waitForRoom: async (options) => await (await readBrowserRallarRuntime()).waitForRoom(options),
        crdt: {
            open: async (input) => await (await readBrowserRallarRuntime()).crdt.open(input),
            apply: async (input) => await (await readBrowserRallarRuntime()).crdt.apply(input),
            read: async (input) => await (await readBrowserRallarRuntime()).crdt.read(input),
            sync: async (input) => await (await readBrowserRallarRuntime()).crdt.sync(input),
            health: async (input) => await (await readBrowserRallarRuntime()).crdt.health(input),
            wait: async (input) => await (await readBrowserRallarRuntime()).crdt.wait(input),
            undo: async (input) => await (await readBrowserRallarRuntime()).crdt.undo(input),
            redo: async (input) => await (await readBrowserRallarRuntime()).crdt.redo(input),
            close: async (input) => await (await readBrowserRallarRuntime()).crdt.close(input),
            destroy: async (input) => await (await readBrowserRallarRuntime()).crdt.destroy(input)
        },
        director: createSpaBrowserRallarDirectorRuntime(),
        formation: createSpaBrowserRallarFormationRuntime(),
        rooms: { leave: async () => await (await readBrowserRallarRuntime()).leaveRoom() },
        close: async () => await (await readBrowserRallarRuntime()).close(),
        health: async (input) => {
            const rtcDiagnosticsPeerIds = decodeRtcDiagnosticsPeerIds(input?.rtcDiagnosticsPeerIds);
            return await (await readBrowserRallarRuntime()).health({
                includeRtcDiagnostics: input?.includeRtcDiagnostics === true,
                ...(rtcDiagnosticsPeerIds === undefined ? {} : { rtcDiagnosticsPeerIds })
            });
        }
    };
}

/** A failed import is reported by the first command, which awaits the same import. */
export function startSpaBrowserRallarRuntimeImport(): void {
    if (!readBrowserWindow().__blackBoxRallar) {
        void readBrowserRallarRuntimeImport().catch(() => undefined);
    }
}

export function installSpaBrowserRallarEventBridge(
    runtime: Pick<RallarBlackBoxBrowserTestRuntime, 'receiveRallarBrowserEvent'>
): () => void {
    const targetWindow = readBrowserWindow();
    const previous = targetWindow.__blackBoxRallarEmit;
    targetWindow.__blackBoxRallarEmit = (event) =>
        runtime.receiveRallarBrowserEvent({
            ...event,
            roomRef: event.roomRef ? { ...event.roomRef } : undefined,
            scope: event.scope ? { ...event.scope } : undefined
        });
    return () => {
        targetWindow.__blackBoxRallarEmit = previous;
    };
}

export function createBrowserWebSocketFactory(): RallarBlackBoxBrowserWebSocketFactory {
    return (url, protocols) => {
        if (typeof WebSocket === 'undefined') {
            throw new Error('WebSocket is not available for browser-rallar WebSocket commands.');
        }
        return toRallarBlackBoxBrowserWebSocket(
            new WebSocket(url, typeof protocols === 'string' || protocols === undefined ? protocols : [...protocols])
        );
    };
}

function createSpaBrowserRallarDirectorRuntime(): RallarBlackBoxBrowserRallarDirectorRuntime {
    return {
        appoint: async (input) => await (await readBrowserRallarRuntime()).director.appoint(input),
        resign: async (input) => await (await readBrowserRallarRuntime()).director.resign(input),
        status: async (input) => await (await readBrowserRallarRuntime()).director.status(input),
        relayStart: async (input) => await (await readBrowserRallarRuntime()).director.relayStart(input),
        intent: async (input) => await (await readBrowserRallarRuntime()).director.intent(input),
        syncRequest: async (input) => await (await readBrowserRallarRuntime()).director.syncRequest(input),
        relayStop: async (input) => await (await readBrowserRallarRuntime()).director.relayStop(input)
    };
}

function createSpaBrowserRallarFormationRuntime(): RallarBlackBoxBrowserRallarFormationRuntime {
    return {
        command: async (input) => {
            const room = requireDecoded(decodeBlackBoxRallarFormationRoom(input));
            const commandInput = requireDecoded(decodeBlackBoxRallarFormationCommandInput({
                command: input.command,
                ...(input.layout === undefined ? {} : { layout: input.layout }),
                ...(input.landing === undefined ? {} : { landing: input.landing })
            }));
            const reason = typeof input.reason === 'string' ? input.reason : undefined;
            return await (await readBrowserRallarRuntime()).formation.command({
                ...room,
                input: commandInput,
                ...(reason === undefined ? {} : { reason })
            });
        },
        readiness: async (input) =>
            await (await readBrowserRallarRuntime()).formation.readiness(
                requireDecoded(decodeBlackBoxRallarFormationRoom(input))
            )
    };
}

async function readBrowserRallarRuntime(): Promise<BlackBoxRallarRuntime> {
    const targetWindow = readBrowserWindow();
    if (!targetWindow.__blackBoxRallar) {
        await readBrowserRallarRuntimeImport();
    }
    const runtime = targetWindow.__blackBoxRallar;
    if (!runtime) {
        throw new Error('browser-rallar provider did not expose window.__blackBoxRallar.');
    }
    return runtime;
}

function readBrowserRallarRuntimeImport(): Promise<void> {
    runtimeImportPromise ??= import('@shared-test/black-box-runner/browser/rallar-browser-runtime.ts').then(
        () => undefined
    );
    return runtimeImportPromise;
}

function readBrowserWindow(): BlackBoxRallarRuntimeInstallationTarget {
    if (typeof window === 'undefined') {
        throw new Error('browser-rallar provider requires a browser window.');
    }
    return window;
}

function requireDecoded<T>(decoding: Either<readonly BlackBoxRallarFormationInputIssue[], T>): T {
    return decoding.fold(
        (issues) => {
            const details = issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ');
            throw new Error(`browser-rallar formation command input is not valid. ${details}`);
        },
        (decoded) => decoded
    );
}

function toRallarBlackBoxBrowserWebSocket(socket: WebSocket): RallarBlackBoxBrowserWebSocket {
    return {
        get readyState() {
            return socket.readyState;
        },
        get protocol() {
            return socket.protocol;
        },
        get url() {
            return socket.url;
        },
        get bufferedAmount() {
            return socket.bufferedAmount;
        },
        send: (data) => {
            socket.send(
                ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice() : data
            );
        },
        close: (code, reason) => socket.close(code, reason),
        addEventListener: (type, listener) => socket.addEventListener(type, listener),
        removeEventListener: (type, listener) => socket.removeEventListener(type, listener)
    };
}

function decodeRtcDiagnosticsPeerIds(value: unknown): readonly string[] | undefined {
    if (!Array.isArray(value)) {
        return undefined;
    }
    return value.every((peerId) => typeof peerId === 'string') ? value : undefined;
}
