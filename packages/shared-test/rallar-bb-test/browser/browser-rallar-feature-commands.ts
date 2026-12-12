import { toError } from '@shared/resilience/to-error.ts';
import { toRallarBlackBoxRuntimeDiagnostic } from '../diagnostics.ts';
import type {
    RallarBlackBoxTestCommandContext,
    RallarBlackBoxTestCommandOutcome,
    RallarBlackBoxTestRecord
} from '../rallar-black-box-test-contracts.ts';
import { toRecipeCaptureConnectionInput } from './browser-rallar-command-input.ts';

import { createBrowserCommandAbortScope, withBrowserCommandAbort } from './browser-command-cancellation.ts';
import type {
    CommandWithId,
    RallarBlackBoxBrowserRallarRuntime,
    RallarBlackBoxBrowserRallarRuntimeMethod
} from './browser-command-contracts.ts';
import type { BrowserCommandEnvironment } from './browser-command-environment.ts';
import { replaceCommandPlaceholders } from './browser-command-placeholders.ts';
import { decodeBrowserCommandRecord } from './browser-command-values.ts';

type FeatureName = 'crdt' | 'director' | 'formation' | 'rooms';

interface FeatureDiagnostic {
    readonly topic: string;
    readonly severity: 'info' | 'error';
    /** Absent when the page runtime answered with no result record. */
    readonly value: RallarBlackBoxTestRecord | undefined;
    readonly error: Error | undefined;
}

interface RunFeatureCommandInput {
    readonly command: CommandWithId;
    readonly context: RallarBlackBoxTestCommandContext;
    readonly successTopic: string;
    readonly failureTopic: string;
    readonly failureValue: RallarBlackBoxTestRecord;
    readonly method: RallarBlackBoxBrowserRallarRuntimeMethod;
    readonly runtimeInput: RallarBlackBoxTestRecord;
}

const CRDT_COMMANDS = [
    { kind: 'crdt.open', method: 'open', successTopic: 'rallar.bb.crdt.opened' },
    { kind: 'crdt.apply', method: 'apply', successTopic: 'rallar.bb.crdt.applied' },
    { kind: 'crdt.read', method: 'read', successTopic: 'rallar.bb.crdt.read' },
    { kind: 'crdt.sync', method: 'sync', successTopic: 'rallar.bb.crdt.synced' },
    { kind: 'crdt.health', method: 'health', successTopic: 'rallar.bb.crdt.health' },
    { kind: 'crdt.wait', method: 'wait', successTopic: 'rallar.bb.crdt.wait_matched' },
    { kind: 'crdt.undo', method: 'undo', successTopic: 'rallar.bb.crdt.undone' },
    { kind: 'crdt.redo', method: 'redo', successTopic: 'rallar.bb.crdt.redone' },
    { kind: 'crdt.close', method: 'close', successTopic: 'rallar.bb.crdt.closed' },
    { kind: 'crdt.destroy', method: 'destroy', successTopic: 'rallar.bb.crdt.destroyed' }
] as const;

const DIRECTOR_COMMANDS = [
    { kind: 'director.appoint', method: 'appoint', successTopic: 'rallar.bb.director.appointed' },
    { kind: 'director.resign', method: 'resign', successTopic: 'rallar.bb.director.resigned' },
    { kind: 'director.status', method: 'status', successTopic: 'rallar.bb.director.status' },
    { kind: 'director.relay.start', method: 'relayStart', successTopic: 'rallar.bb.director.relay_started' },
    { kind: 'director.intent', method: 'intent', successTopic: 'rallar.bb.director.intent_sent' },
    { kind: 'director.sync.request', method: 'syncRequest', successTopic: 'rallar.bb.director.sync_requested' },
    { kind: 'director.relay.stop', method: 'relayStop', successTopic: 'rallar.bb.director.relay_stopped' }
] as const;

const FORMATION_COMMANDS = [
    { kind: 'formation.command', method: 'command', successTopic: 'rallar.bb.formation.commanded' },
    { kind: 'formation.readiness', method: 'readiness', successTopic: 'rallar.bb.formation.ready' }
] as const;

const ROOMS_COMMANDS = [
    { kind: 'rooms.leave', method: 'leave', successTopic: 'rallar.bb.rooms.left' }
] as const;

const UNSUPPORTED_FEATURE_MESSAGES: Readonly<Record<FeatureName, string>> = {
    crdt: 'Browser Rallar runtime does not support CRDT commands.',
    director: 'Browser Rallar runtime does not support director commands.',
    formation: 'Browser Rallar runtime does not support formation commands.',
    rooms: 'Browser Rallar runtime does not support rooms commands.'
};

export class BrowserRallarFeatureCommands {
    private readonly environment: BrowserCommandEnvironment;

    constructor(environment: BrowserCommandEnvironment) {
        this.environment = environment;
    }

    async dispatch(
        command: CommandWithId,
        context: RallarBlackBoxTestCommandContext
    ): Promise<RallarBlackBoxTestCommandOutcome | undefined> {
        const crdt = CRDT_COMMANDS.find((entry) => entry.kind === command.kind);
        if (crdt) {
            return await this.runCrdtCommand(command, context, crdt);
        }
        const director = DIRECTOR_COMMANDS.find((entry) => entry.kind === command.kind);
        if (director) {
            const runtime = this.requireFeatureRuntime(command, context, 'director');
            const input = this.toRoomScopedRuntimeInput(command, context);
            return await runFeatureCommand(this.environment, {
                command,
                context,
                successTopic: director.successTopic,
                failureTopic: 'rallar.bb.director.failed',
                failureValue: { method: director.method, kind: command.kind, handle: input.handle },
                method: (runtimeInput) => runtime[director.method](runtimeInput),
                runtimeInput: input
            });
        }
        const formation = FORMATION_COMMANDS.find((entry) => entry.kind === command.kind);
        if (formation) {
            return await this.runFormationCommand(command, context, formation);
        }
        const rooms = ROOMS_COMMANDS.find((entry) => entry.kind === command.kind);
        return rooms ? await this.runRoomsCommand(command, context, rooms) : undefined;
    }

    /** The page leaves the room its connection names, so the command carries no room of its own. */
    private async runRoomsCommand(
        command: CommandWithId,
        context: RallarBlackBoxTestCommandContext,
        selection: (typeof ROOMS_COMMANDS)[number]
    ): Promise<RallarBlackBoxTestCommandOutcome> {
        const runtime = this.requireFeatureRuntime(command, context, 'rooms');
        return await runFeatureCommand(this.environment, {
            command,
            context,
            successTopic: selection.successTopic,
            failureTopic: 'rallar.bb.rooms.failed',
            failureValue: { method: selection.method, kind: command.kind },
            method: (runtimeInput) => runtime[selection.method](runtimeInput),
            runtimeInput: {}
        });
    }

    private async runCrdtCommand(
        command: CommandWithId,
        context: RallarBlackBoxTestCommandContext,
        selection: (typeof CRDT_COMMANDS)[number]
    ): Promise<RallarBlackBoxTestCommandOutcome> {
        const runtime = this.requireFeatureRuntime(command, context, 'crdt');
        const input = this.toCrdtRuntimeInput(command, context);
        const { method, successTopic } = selection;
        if (method === 'wait') {
            recordFeatureDiagnostic(command, context, {
                topic: 'rallar.bb.crdt.waiting',
                severity: 'info',
                value: {
                    method,
                    kind: command.kind,
                    handle: input.handle,
                    conditions: input.conditions,
                    timeoutMs: input.timeoutMs,
                    intervalMs: input.intervalMs,
                    stableForMs: input.stableForMs
                },
                error: undefined
            });
        }
        return await runFeatureCommand(this.environment, {
            command,
            context,
            successTopic,
            failureTopic: 'rallar.bb.crdt.failed',
            failureValue: { method, kind: command.kind, handle: input.handle },
            method: (runtimeInput) => runtime[method](runtimeInput),
            runtimeInput: input
        });
    }

    private async runFormationCommand(
        command: CommandWithId,
        context: RallarBlackBoxTestCommandContext,
        selection: (typeof FORMATION_COMMANDS)[number]
    ): Promise<RallarBlackBoxTestCommandOutcome> {
        const runtime = this.requireFeatureRuntime(command, context, 'formation');
        const input = this.toRoomScopedRuntimeInput(command, context);
        return await runFeatureCommand(this.environment, {
            command,
            context,
            successTopic: selection.successTopic,
            failureTopic: 'rallar.bb.formation.failed',
            failureValue: { method: selection.method, kind: command.kind },
            method: (runtimeInput) => runtime[selection.method](runtimeInput),
            runtimeInput: input
        });
    }

    private requireFeatureRuntime<F extends FeatureName>(
        command: CommandWithId,
        context: RallarBlackBoxTestCommandContext,
        feature: F
    ): NonNullable<RallarBlackBoxBrowserRallarRuntime[F]> {
        const runtime = this.environment.rallarRuntime?.[feature];
        if (runtime) {
            return runtime;
        }
        const message = UNSUPPORTED_FEATURE_MESSAGES[feature];
        const refusal = feature === 'formation' || feature === 'rooms'
            ? { kind: command.kind }
            : { kind: command.kind, handle: toFeatureCommandFields(command).handle, reason: 'unsupported-runtime' };
        const topic = `rallar.bb.${feature}.failed`;
        context.recordEvent({
            kind: 'diagnostic',
            topic,
            commandId: command.commandId,
            severity: 'error',
            payload: toRallarBlackBoxRuntimeDiagnostic({
                topic,
                severity: 'error',
                commandId: command.commandId,
                message,
                detail: refusal,
                payload: refusal,
                source: 'browser-adapter'
            })
        });
        throw new Error(message);
    }

    private toCrdtRuntimeInput(
        command: CommandWithId,
        context: RallarBlackBoxTestCommandContext
    ): RallarBlackBoxTestRecord {
        const config = context.config();
        const resolved = toFeatureCommandFields(replaceCommandPlaceholders(command, {
            config,
            session: this.environment.readSession(),
            wsTicket: undefined
        }));
        if (command.kind !== 'crdt.open') {
            return resolved;
        }
        const configuredRallar = config?.rallar ?? {};
        return {
            ...resolved,
            handle: resolved.handle === undefined ? command.commandId : resolved.handle,
            apiBaseUrl: resolved.apiBaseUrl ?? config?.apiBaseUrl ?? configuredRallar.apiBaseUrl,
            actor: resolved.actor ?? config?.actor,
            sessionId: resolved.sessionId ?? config?.sessionId ?? configuredRallar.sessionId,
            roomId: resolved.roomId ?? config?.roomId,
            rallar: {
                ...configuredRallar,
                ...decodeBrowserCommandRecord(resolved.rallar),
                ...toRecipeCaptureConnectionInput(context.rtcCapture, decodeBrowserCommandRecord(resolved.rallar))
            }
        };
    }

    private toRoomScopedRuntimeInput(
        command: CommandWithId,
        context: RallarBlackBoxTestCommandContext
    ): RallarBlackBoxTestRecord {
        const config = context.config();
        const resolved = toFeatureCommandFields(replaceCommandPlaceholders(command, {
            config,
            session: this.environment.readSession(),
            wsTicket: undefined
        }));
        const configuredRallar = config?.rallar ?? {};
        const defaults = config?.defaults ?? {};
        const roomId = resolved.roomId ?? config?.roomId ?? defaults.groupId;
        const applicationId = resolved.applicationId ?? configuredRallar.applicationId ?? defaults.applicationId;
        const workspaceId = resolved.workspaceId ?? configuredRallar.workspaceId ?? defaults.workspaceId;
        return {
            ...resolved,
            ...(roomId !== undefined ? { roomId } : {}),
            ...(applicationId !== undefined ? { applicationId } : {}),
            ...(workspaceId !== undefined ? { workspaceId } : {}),
            actor: resolved.actor ?? config?.actor,
            sessionId: resolved.sessionId ?? config?.sessionId ?? configuredRallar.sessionId,
            rallar: { ...configuredRallar, ...decodeBrowserCommandRecord(resolved.rallar) }
        };
    }
}

async function runFeatureCommand(
    environment: BrowserCommandEnvironment,
    input: RunFeatureCommandInput
): Promise<RallarBlackBoxTestCommandOutcome> {
    const { command, context } = input;
    const abort = createBrowserCommandAbortScope(command, context, environment.now);
    try {
        const value = decodeBrowserCommandRecord(
            await withBrowserCommandAbort(input.method(input.runtimeInput), abort.signal)
        );
        recordFeatureDiagnostic(command, context, {
            topic: input.successTopic,
            severity: 'info',
            value,
            error: undefined
        });
        return { status: 'ok', value, nextStatus: context.state().status };
    }
    catch (caught) {
        const error = toError(caught);
        recordFeatureDiagnostic(command, context, {
            topic: input.failureTopic,
            severity: 'error',
            value: input.failureValue,
            error
        });
        throw error;
    }
    finally {
        abort.cleanup();
    }
}

function recordFeatureDiagnostic(
    command: CommandWithId,
    context: RallarBlackBoxTestCommandContext,
    diagnostic: FeatureDiagnostic
): void {
    context.recordEvent({
        kind: 'diagnostic',
        topic: diagnostic.topic,
        commandId: command.commandId,
        severity: diagnostic.severity,
        payload: toRallarBlackBoxRuntimeDiagnostic({
            topic: diagnostic.topic,
            severity: diagnostic.severity,
            commandId: command.commandId,
            message: diagnostic.error?.message,
            detail: diagnostic.value,
            payload: diagnostic.value,
            error: diagnostic.error,
            source: 'browser-adapter'
        })
    });
}

function toFeatureCommandFields(command: CommandWithId): RallarBlackBoxTestRecord {
    return Object.fromEntries(Object.entries(command));
}
