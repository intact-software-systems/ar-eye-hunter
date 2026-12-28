import type { ALCongestionCounters } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { readSession } from '@shared/api/auth.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type {
    BrowserDiagnosticsReceipt,
    RallarBlackBoxRoutineBrowserDiagnostics
} from '../black-box-runner/fixtures/browser-diagnostics-recording.ts';
import {
    dispatchAlmBrowserCommand,
    type RallarBlackBoxAlmBrowserPort,
    type RallarBlackBoxAlmCommandWithId
} from './alm/browser-adapter-alm-commands.ts';
import { decodeALCongestionCounters } from './alm/decode-al-congestion-counters.ts';
import { decodeRallarBlackBoxTestAlmUsage } from './alm/decode-rallar-black-box-test-alm-usage.ts';
import {
    createBrowserCommandAbortScope,
    withBrowserCommandAbort
} from './browser/browser-command-cancellation.ts';
import type {
    CommandWithId,
    CreateRallarBlackBoxBrowserTestRuntimeOptions,
    RallarBlackBoxBrowserRallarEvent,
    RallarBlackBoxBrowserTestRuntime,
    RallarBlackBoxBrowserWebSocket,
    RallarBlackBoxBrowserWebSocketFactory
} from './browser/browser-command-contracts.ts';
import { requireBrowserCommandRuntime, type BrowserCommandEnvironment } from './browser/browser-command-environment.ts';
import { replaceCommandPlaceholders } from './browser/browser-command-placeholders.ts';
import { decodeBrowserCommandRecord, decodeBrowserCommandString } from './browser/browser-command-values.ts';
import { BrowserHttpRequests } from './browser/browser-http-requests.ts';
import { BrowserRallarFeatureCommands } from './browser/browser-rallar-feature-commands.ts';
import { BrowserRtcCommands } from './browser/browser-rtc-commands.ts';
import { BrowserRtcStream } from './browser/browser-rtc-stream.ts';
import { BrowserWebSocketCommands } from './browser/browser-web-socket-commands.ts';
import { isRoutineBrowserDiagnostic } from './browser/diagnostic-recording/is-routine-browser-diagnostic.ts';
import { toRallarBrowserEventInput } from './browser/to-rallar-browser-event-input.ts';
import { measureBrowserClockOffset, type BrowserClockEnvironment } from './clock/measure-browser-clock-offset.ts';
import { computeRallarBlackBoxDiagnosticSeverity } from './diagnostics.ts';
import { decodeRtcCaptureSupport } from './distributed/rtc-capture-support.ts';
import {
    createCommandAddressCheck,
    readPageOrigin,
    type OwnAddressCheck
} from './own-addresses/create-own-address-check.ts';
import { toOwnAddressEnvironment, validateControlServerConfig } from './own-addresses/to-own-address-environment.ts';
import type {
    RallarBlackBoxTestAlmUsage,
    RallarBlackBoxTestCleanupInput,
    RallarBlackBoxTestCommandContext,
    RallarBlackBoxTestCommandOutcome,
    RallarBlackBoxTestConfig,
    RallarBlackBoxTestRecord,
    RallarBlackBoxTestRuntimeEventInput
} from './rallar-black-box-test-contracts.ts';
import { createRallarBlackBoxTestRuntime } from './runtime/create-rallar-black-box-test-runtime.ts';
import { decodeRallarBlackBoxRtcPaths } from './runtime/decode-rallar-black-box-rtc-paths.ts';
import type { RallarBlackBoxEventHistoryPolicy } from './runtime/event-history.ts';
import type { RallarBlackBoxRtcPaths } from './runtime/runtime-stats-contracts.ts';
import { sleepWithAbort } from './runtime/sleep-with-abort.ts';

export interface CreateRallarBlackBoxBrowserTestRuntimeInput extends BrowserClockEnvironment {
    readonly eventHistory: RallarBlackBoxEventHistoryPolicy;
    readonly routineBrowserDiagnostics: RallarBlackBoxRoutineBrowserDiagnostics;
    /** Whether a command of the control server may use the address. */
    readonly isOwnAddress: OwnAddressCheck;
    readonly idFactory: (prefix: string) => string;
}

const DEFAULT_WS_OPEN_TIMEOUT_MS = 5_000;
const DEFAULT_HTTP_BODY_LIMIT = 64_000;

const FEATURE_COMMAND_PREFIXES: readonly string[] = ['crdt.', 'director.', 'formation.', 'rooms.'];

namespace BrowserCommandAdapter {
    export interface ClosedResources {
        readonly webSocketCount: number;
        /** Absent without a page runtime, or when its close returned no result record. */
        readonly rallar: RallarBlackBoxTestRecord | undefined;
        readonly errors: readonly BrowserWebSocketCommands.CloseError[];
    }

    /** What runs a command, bound to the ways out of the page the command may take. */
    export interface CommandOwners {
        readonly environment: CreateRallarBlackBoxBrowserTestRuntimeInput;
        readonly sockets: BrowserWebSocketCommands;
        readonly http: BrowserHttpRequests;
        readonly rtc: BrowserRtcCommands;
        readonly features: BrowserRallarFeatureCommands;
    }
}

class BrowserCommandAdapter {
    private readonly environment: CreateRallarBlackBoxBrowserTestRuntimeInput;
    private readonly pageOwners: BrowserCommandAdapter.CommandOwners;
    private readonly controlServerOwners: BrowserCommandAdapter.CommandOwners;
    private omittedRoutineBrowserDiagnostics = 0;
    private forwardedBrowserDiagnostics = 0;

    constructor(environment: CreateRallarBlackBoxBrowserTestRuntimeInput) {
        this.environment = environment;
        const openSockets = { webSockets: new Map(), disposers: new Map() };
        this.pageOwners = createCommandOwners(environment, openSockets);
        this.controlServerOwners = createCommandOwners(
            toOwnAddressEnvironment(environment, environment.isOwnAddress),
            openSockets
        );
    }

    receiveRallarBrowserEvent(
        event: RallarBlackBoxBrowserRallarEvent
    ): RallarBlackBoxTestRuntimeEventInput | undefined {
        const normalized = toRallarBrowserEventInput(event);
        // Check raw detail: normalization can replace absent data with event metadata.
        const omit = this.environment.routineBrowserDiagnostics === 'disabled' &&
            event.kind === 'diagnostic' && event.routineBrowserDiagnostic === true &&
            isRoutineBrowserDiagnostic(normalized.topic, event.data) &&
            normalized.kind === 'diagnostic' && normalized.severity === 'info' &&
            computeRallarBlackBoxDiagnosticSeverity({
                    topic: normalized.topic,
                    error: normalized.payload.error,
                    detail: normalized.payload.data
                }) === 'info';
        if (omit) {
            this.omittedRoutineBrowserDiagnostics++;
            return undefined;
        }
        if (normalized.kind === 'diagnostic') {
            this.forwardedBrowserDiagnostics++;
        }
        return normalized;
    }

    private getDiagnosticsReceipt(): BrowserDiagnosticsReceipt {
        return {
            routineBrowserDiagnostics: this.environment.routineBrowserDiagnostics,
            omittedRoutineBrowserDiagnostics: this.omittedRoutineBrowserDiagnostics,
            forwardedBrowserDiagnostics: this.forwardedBrowserDiagnostics
        };
    }

    async dispatch(
        command: CommandWithId,
        context: RallarBlackBoxTestCommandContext
    ): Promise<RallarBlackBoxTestCommandOutcome | undefined> {
        const delayMs = toCommandLocalDelayMs(command);
        if (delayMs > 0) {
            await this.environment.sleep(delayMs, context.abortSignal?.());
        }
        const owners = context.fromControlServer ? this.controlServerOwners : this.pageOwners;
        if (FEATURE_COMMAND_PREFIXES.some((prefix) => command.kind.startsWith(prefix))) {
            return await owners.features.dispatch(command, context);
        }
        switch (command.kind) {
            case 'rtc.connect':
                return await owners.rtc.connectRtc(command, context);
            case 'rtc.send':
                return await owners.rtc.sendRtc(command, context);
            case 'rtc.stream':
                return await new BrowserRtcStream({ environment: owners.environment, command, context }).start();
            case 'ws.open':
                return await owners.sockets.openWebSocket(command, context);
            case 'ws.send':
                return await owners.sockets.sendWebSocket(command, context);
            case 'ws.close':
                return owners.sockets.closeWebSocket(command);
            case 'http.request':
                return await owners.http.httpRequest(command, context);
            case 'clock.offset':
                return await measureBrowserClockOffset(command, context, owners.environment);
            case 'messages.send':
            case 'messages.observe':
            case 'messages.cancel':
            case 'messages.received':
            case 'messages.receipts':
            case 'messages.control':
            case 'messages.awaitReply':
            case 'messages.reply':
            case 'messages.subscribe':
            case 'messages.unsubscribe':
            case 'messages.subscriptions':
            case 'fault.inject':
            case 'storage.counters':
            case 'agent.reload':
                return await dispatchAlmBrowserCommand(createAlmBrowserPort(owners.environment), command, context);
            default:
                return await this.dispatchLifecycleCommand(command, context);
        }
    }

    async cleanupOwnedResources(
        input: RallarBlackBoxTestCleanupInput,
        context: RallarBlackBoxTestCommandContext
    ): Promise<void> {
        const resources = await this.closeOwnedResources(true);
        context.recordEvent({
            kind: 'event',
            topic: 'rallar.bb.cleanup.resources_closed',
            commandId: input.commandId,
            severity: 'info',
            payload: {
                ...input,
                webSocketCount: resources.webSocketCount,
                rallar: resources.rallar,
                ...(resources.errors.length > 0 ? { errors: resources.errors } : {})
            }
        });
    }

    private async dispatchLifecycleCommand(
        command: CommandWithId,
        context: RallarBlackBoxTestCommandContext
    ): Promise<RallarBlackBoxTestCommandOutcome | undefined> {
        switch (command.kind) {
            case 'health':
                return {
                    status: 'ok',
                    value: {
                        rallar: await this.environment.rallarRuntime?.health({
                            includeRtcDiagnostics: command.includeRtcDiagnostics === true
                        }),
                        stats: await context.updateStats(command.commandId),
                        browserDiagnostics: this.getDiagnosticsReceipt(),
                        webSockets: this.pageOwners.sockets.connectionNames()
                    },
                    nextStatus: context.state().status
                };
            case 'close':
                return await this.close(command, context);
            case 'reset': {
                const resources = await this.closeOwnedResources(false);
                return {
                    status: 'ok',
                    value: { reset: true, rallar: resources.rallar, webSocketCount: resources.webSocketCount },
                    nextStatus: 'idle'
                };
            }
            default:
                return undefined;
        }
    }

    private async close(
        command: Extract<CommandWithId, { kind: 'close'; }>,
        context: RallarBlackBoxTestCommandContext
    ): Promise<RallarBlackBoxTestCommandOutcome> {
        const resources = await this.closeOwnedResources(false);
        const value = { closed: true, rallar: resources.rallar, webSocketCount: resources.webSocketCount };
        context.recordEvent({
            kind: 'event',
            topic: 'rallar.bb.closed',
            commandId: command.commandId,
            severity: 'info',
            payload: value
        });
        return { status: 'ok', value, nextStatus: 'idle' };
    }

    private async closeOwnedResources(tolerant: boolean): Promise<BrowserCommandAdapter.ClosedResources> {
        const { webSocketCount, errors } = this.pageOwners.sockets.closeAll();
        const closeErrors = [...errors];
        let rallar: RallarBlackBoxTestRecord | undefined;
        try {
            rallar = decodeBrowserCommandRecord(await this.environment.rallarRuntime?.close());
        }
        catch (caught) {
            closeErrors.push({ connection: 'rallar', error: toError(caught) });
        }
        if (closeErrors.length > 0 && !tolerant) {
            throw new Error('Failed to close one or more browser adapter resources.');
        }
        return { webSocketCount, rallar, errors: closeErrors };
    }
}

function createCommandOwners(
    environment: CreateRallarBlackBoxBrowserTestRuntimeInput,
    openSockets: BrowserWebSocketCommands.OpenSockets
): BrowserCommandAdapter.CommandOwners {
    return {
        environment,
        sockets: new BrowserWebSocketCommands(environment, openSockets),
        http: new BrowserHttpRequests(environment),
        rtc: new BrowserRtcCommands(environment),
        features: new BrowserRallarFeatureCommands(environment)
    };
}

function createAlmBrowserPort(
    environment: CreateRallarBlackBoxBrowserTestRuntimeInput
): RallarBlackBoxAlmBrowserPort {
    return {
        requireRuntime: () => requireBrowserCommandRuntime(environment),
        commandAbortScope: (command, context) => createBrowserCommandAbortScope(command, context, environment.now),
        withAbort: (operation, signal) => withBrowserCommandAbort(operation, signal),
        resolveCommandFields: (command, context) =>
            replaceCommandPlaceholders(command, {
                config: context.config(),
                session: environment.readSession(),
                wsTicket: undefined
            }),
        resolveConnection: (command, context) => resolveAlmConnectionName(command, context.config()),
        sleep: (ms) => environment.sleep(ms),
        now: () => environment.now()
    };
}

export function createDefaultRallarBlackBoxBrowserTestRuntime(
    options: CreateRallarBlackBoxBrowserTestRuntimeOptions = {}
): RallarBlackBoxBrowserTestRuntime {
    let sequence = 1;
    return createRallarBlackBoxBrowserTestRuntime({
        eventHistory: options.eventHistory ?? { mode: 'full' },
        routineBrowserDiagnostics: options.routineBrowserDiagnostics ?? 'enabled',
        isOwnAddress: options.isOwnAddress ?? createCommandAddressCheck(readPageOrigin()),
        rallarRuntime: options.rallarRuntime,
        fetch: options.fetch ?? globalThis.fetch?.bind(globalThis),
        webSocketFactory: options.webSocketFactory ?? createDefaultBrowserWebSocketFactory(),
        defaultWsOpenTimeoutMs: options.defaultWsOpenTimeoutMs ?? DEFAULT_WS_OPEN_TIMEOUT_MS,
        defaultHttpBodyLimit: options.defaultHttpBodyLimit ?? DEFAULT_HTTP_BODY_LIMIT,
        now: options.now ?? Date.now,
        nowMonotonicMs: options.nowMonotonicMs ?? (() => performance.now()),
        readSession: options.readSession ?? readOptionalBrowserSession,
        requestId: options.requestId ?? (() => crypto.randomUUID()),
        sleep: options.sleep ?? sleepWithAbort,
        idFactory: options.idFactory ??
            ((prefix) => prefix === 'runtime-instance' ? crypto.randomUUID() : `${prefix}-${sequence++}`)
    });
}

export function createRallarBlackBoxBrowserTestRuntime(
    input: CreateRallarBlackBoxBrowserTestRuntimeInput
): RallarBlackBoxBrowserTestRuntime {
    const dependencies = Object.freeze({ ...input });
    const adapter = new BrowserCommandAdapter(dependencies);
    const rallarRuntime = dependencies.rallarRuntime;
    const runtime = createRallarBlackBoxTestRuntime({
        eventHistory: dependencies.eventHistory,
        now: dependencies.now,
        sleep: dependencies.sleep,
        idFactory: dependencies.idFactory,
        commandRunner: (command, context) => adapter.dispatch(command, context),
        cleanup: (input, context) => adapter.cleanupOwnedResources(input, context),
        validateControlServerConfig: (config) => validateControlServerConfig(config, dependencies.isOwnAddress),
        readAlmUsage: rallarRuntime === undefined
            ? undefined
            : async () => decodeAlmUsageResultValue(await rallarRuntime.readAlmUsage()),
        readCongestionCounters: rallarRuntime === undefined
            ? undefined
            : async () => decodeCongestionCountersResultValue(await rallarRuntime.readCongestionCounters()),
        readRtcPaths: rallarRuntime === undefined
            ? undefined
            : async () => decodeRtcPathsResultValue(await rallarRuntime.readRtcPaths())
    });

    Object.defineProperty(runtime, 'rtcCaptureSupport', {
        value: decodeRtcCaptureSupport(dependencies.rallarRuntime?.rtcCaptureSupport).right?.support,
        enumerable: true
    });
    return Object.assign(runtime, {
        receiveRallarBrowserEvent(event: RallarBlackBoxBrowserRallarEvent): void {
            const admitted = adapter.receiveRallarBrowserEvent(event);
            if (admitted) {
                runtime.recordEvent(admitted);
            }
        }
    });
}

/** `undefined` is the page before its connect; anything else the page returns must be a whole report. */
function decodeAlmUsageResultValue(value: unknown): RallarBlackBoxTestAlmUsage | undefined {
    if (value === undefined) {
        return undefined;
    }
    return decodeRallarBlackBoxTestAlmUsage(value).fold(
        (issues) => {
            throw new TypeError(`The page's session ledger report is not valid: ${issues.join('; ')}`);
        },
        (report) => report
    );
}

/** `undefined` is the page before its connect; anything else the page returns must carry all three counts. */
function decodeCongestionCountersResultValue(value: unknown): ALCongestionCounters | undefined {
    if (value === undefined) {
        return undefined;
    }
    return decodeALCongestionCounters(value).fold(
        (issues) => {
            throw new TypeError(`The page's congestion counters are not valid: ${issues.join('; ')}`);
        },
        (counters) => counters
    );
}

/** `undefined` is the page before its connect; anything else the page returns must name each peer. */
function decodeRtcPathsResultValue(value: unknown): RallarBlackBoxRtcPaths | undefined {
    if (value === undefined) {
        return undefined;
    }
    return decodeRallarBlackBoxRtcPaths(value).fold(
        (issues) => {
            throw new TypeError(`The page's RTC paths are not valid: ${issues.join('; ')}`);
        },
        (paths) => paths
    );
}

function toCommandLocalDelayMs(command: CommandWithId): number {
    const value = command.metadata?.localDelayMs;
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function readOptionalBrowserSession(): AuthSession | undefined {
    if (typeof localStorage === 'undefined') {
        return undefined;
    }
    try {
        return readSession();
    }
    catch {
        return undefined;
    }
}

function resolveAlmConnectionName(
    command: RallarBlackBoxAlmCommandWithId,
    config: RallarBlackBoxTestConfig | undefined
): string {
    const commandConnection = 'connection' in command ? command.connection : undefined;
    return commandConnection ?? decodeBrowserCommandString(config?.defaults?.connection) ?? config?.actor ?? 'default';
}

function createDefaultBrowserWebSocketFactory(): RallarBlackBoxBrowserWebSocketFactory | undefined {
    const WebSocketConstructor = globalThis.WebSocket;
    if (!WebSocketConstructor) {
        return undefined;
    }
    return (url, protocols) =>
        new WebSocketConstructor(
            url,
            typeof protocols === 'string' || protocols === undefined ? protocols : [...protocols]
        ) as RallarBlackBoxBrowserWebSocket;
}
