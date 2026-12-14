import type { WaitForLayout } from '@shared-test/rallar-bb-test/barrier/wait-for-layout.ts';
import { computeWaitDeadlineEpochMs } from '@shared-test/rallar-bb-test/wait/wait-for-event.ts';
import type { RallarMessagePayload } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarRealtimeSendResult, RallarRtcSendInput } from '@shared-web/browser/rallar.ts';
import { AL_DELIVERY_ADMITTED_STATES } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { BlackBoxRallarRuntimeDiagnostics } from '../black-box-rallar-diagnostics.ts';
import type {
    BlackBoxRallarConnectionConfig,
    BlackBoxRallarMessagesRtcSendDiagnostics,
    BlackBoxRallarRealtimeSendDiagnostics,
    BlackBoxRallarSendDiagnostics,
    BlackBoxRallarSendInput
} from '../black-box-rallar-operation-contracts.ts';
import { blackBoxRallarRoomRefOf, blackBoxRallarScopeDiagnosticsOf } from '../black-box-rallar-operation-policy.ts';
import type {
    BlackBoxBrowserMessagesDependency,
    BlackBoxBrowserRealtimeDependency
} from '../browser-rallar-runtime-composition.ts';
import {
    resolveBlackBoxRallarLaneId,
    resolveBlackBoxRallarTopicId,
    resolveBlackBoxRallarTransport,
    resolveBlackBoxRallarTypeId
} from '../connection/black-box-rallar-connection-policy.ts';
import type { BlackBoxRallarHealthReader } from '../connection/black-box-rallar-health-reader.ts';
import { requireBlackBoxRallarInput } from '../decode-black-box-rallar-command-input.ts';
import { toDeliveryObservation } from './black-box-rallar-delivery-ledger.ts';
import type {
    BlackBoxRallarMessagingLease,
    BlackBoxRallarMessagingResourceController
} from './create-black-box-rallar-messaging-resource-controller.ts';
import { decodeBlackBoxRallarSendInput, type BlackBoxRallarSendCommand } from './decode-black-box-rallar-send-input.ts';

export namespace BlackBoxRallarRtcSendController {
    export interface Input {
        readonly messages: BlackBoxBrowserMessagesDependency;
        readonly realtime: BlackBoxBrowserRealtimeDependency;
        readonly resources: BlackBoxRallarMessagingResourceController;
        readonly health: BlackBoxRallarHealthReader;
        readonly diagnostics: BlackBoxRallarRuntimeDiagnostics;
        requireConfig(): BlackBoxRallarConnectionConfig;
        now(): number;
        operationSignal(): AbortSignal;
    }
}

interface RealtimeSendTarget {
    readonly config: BlackBoxRallarConnectionConfig;
    readonly context: RealtimeSendContext;
    readonly lease: BlackBoxRallarMessagingLease;
    readonly deadlineEpochMs: number | undefined;
    readonly signal: AbortSignal | undefined;
    readonly waitForLayout: WaitForLayout | undefined;
}

interface RealtimeSendContext extends BlackBoxRallarRuntimeDiagnostics.Context {
    readonly transport: BlackBoxRallarRealtimeSendDiagnostics['transport'];
}

interface ReadyRoom {
    readonly signal: AbortSignal;
    readonly deadlineEpochMs: number;
    readonly selection: BlackBoxRallarHealthReader.ReadySelection;
}

interface RtcMessageSendTarget {
    readonly config: BlackBoxRallarConnectionConfig;
    readonly lease: BlackBoxRallarMessagingLease;
    readonly deadlineEpochMs: number;
    readonly signal: AbortSignal;
}

interface RealtimeSendSummary {
    readonly total: number;
    readonly statuses: Readonly<Record<string, number>>;
    readonly peerIds: readonly string[];
    readonly attentionResults: readonly RallarRealtimeSendResult[];
}

const LATE_SEND_MESSAGE = 'Rallar send completed after the runtime closed.';

/** Owns rtc.send for both the realtime lane and typed messages.rtc, chosen by the transport of the connection. */
export class BlackBoxRallarRtcSendController {
    readonly #input: BlackBoxRallarRtcSendController.Input;

    constructor(input: BlackBoxRallarRtcSendController.Input) {
        this.#input = input;
    }

    /** A send whose fields do not decode fails like a transport failure, with its send_failed diagnostic. */
    send = async (
        command: BlackBoxRallarSendCommand,
        deadlineEpochMs: number | undefined,
        signal: AbortSignal | undefined,
        waitForLayout: WaitForLayout | undefined
    ): Promise<BlackBoxRallarSendDiagnostics> => {
        const config = this.#input.requireConfig();
        const lease = this.#input.resources.lease();
        this.#input.resources.assertCurrent(lease, LATE_SEND_MESSAGE);
        const transport = resolveBlackBoxRallarTransport(config);
        let context: RealtimeSendContext | undefined;
        try {
            const mode = transport === 'messages.ws' ? 'realtime' : transport;
            const normalized = requireBlackBoxRallarInput(decodeBlackBoxRallarSendInput(command, mode));
            if (transport === 'messages.rtc') {
                return await this.#sendMessagesRtc(normalized, {
                    config,
                    lease,
                    deadlineEpochMs: computeWaitDeadlineEpochMs({ deadlineEpochMs }, this.#input.now()),
                    signal: this.#input.operationSignal()
                });
            }
            const scope = blackBoxRallarScopeDiagnosticsOf(config, normalized, 'realtime-room');
            context = {
                ...scope,
                connection: config.connection,
                actor: config.actor,
                transport,
                roomId: scope.roomRef?.groupId ?? normalized.roomId ?? config.roomId,
                laneId: normalized.laneId ?? resolveBlackBoxRallarLaneId(config)
            };
            return await this.#sendRealtime(normalized, {
                config,
                context,
                lease,
                deadlineEpochMs,
                signal,
                waitForLayout
            });
        }
        catch (caught) {
            const error = toError(caught);
            this.#input.diagnostics.emitError({
                config,
                context,
                topic: `rallar.browser.${transport}.send_failed`,
                error,
                data: context ?? { transport }
            });
            throw error;
        }
    };

    async #sendRealtime(
        normalized: BlackBoxRallarSendInput,
        target: RealtimeSendTarget
    ): Promise<BlackBoxRallarRealtimeSendDiagnostics> {
        const { config, context, lease } = target;
        const { roomId, roomRef, laneId } = context;
        const scoped = roomRef !== undefined || roomId !== undefined;
        const explicit = resolveExplicitRealtimePeerIds(normalized, config);
        const waited = normalized.waitForReadyPeersMs === undefined
            ? undefined
            : await this.#waitForReadyPeers(normalized, target, explicit);
        if (waited) {
            this.#input.resources.assertCurrent(lease, LATE_SEND_MESSAGE);
            waited.signal.throwIfAborted();
        }
        const { peerIds, selection } = this.#input.health.readRealtimeSelection(config, context, {
            explicit,
            waited: waited?.selection
        });
        if (waited && this.#input.now() >= waited.deadlineEpochMs) {
            throw new Error('The command deadline expired before room peers were ready.');
        }
        const destination = { roomId, roomRef, laneId, peerIds };
        const details = { ...context, peerIds, selection };

        this.#input.diagnostics.emitDiagnostic(context, 'rallar.browser.realtime.send_started', details);
        const results = await this.#input.realtime.sendJson({
            ...destination,
            data: normalized.data !== undefined ? normalized.data : normalized.payload,
            openTimeoutMs: normalized.openTimeoutMs ?? config.rallar.openTimeoutMs,
            key: normalized.key,
            maxAgeMs: normalized.maxAgeMs
        });
        this.#input.resources.assertCurrent(lease, LATE_SEND_MESSAGE);
        const diagnostics: BlackBoxRallarRealtimeSendDiagnostics = {
            status: results.length === 0 ? 'no-peers' : 'sent',
            ...details,
            results,
            health: this.#input.health.getLaneHealth(config, scoped ? destination : undefined)
        };
        this.#emitRealtimeSendOutcome(context, diagnostics);
        this.#input.diagnostics.emitDiagnostic(context, 'rallar.browser.realtime.send_completed', diagnostics);
        return diagnostics;
    }

    async #waitForReadyPeers(
        normalized: BlackBoxRallarSendInput,
        target: RealtimeSendTarget,
        explicit: readonly string[] | undefined
    ): Promise<ReadyRoom> {
        const { roomRef, transport } = target.context;
        if (
            transport !== 'realtime' || explicit !== undefined ||
            (normalized.roomId !== undefined && normalized.roomId !== roomRef?.groupId)
        ) {
            throw new TypeError('waitForReadyPeersMs requires an implicit realtime send to an exact room.');
        }
        const operation = this.#input.operationSignal();
        const signal = target.signal ? AbortSignal.any([operation, target.signal]) : operation;
        signal.throwIfAborted();
        const now = this.#input.now();
        const deadlineEpochMs = computeWaitDeadlineEpochMs({
            timeoutMs: normalized.waitForReadyPeersMs,
            deadlineEpochMs: target.deadlineEpochMs
        }, now);
        const selection = await this.#input.health.waitForReadyPeers(target.context, {
            signal,
            timeoutMs: deadlineEpochMs - now,
            deadlineEpochMs,
            layoutBarrierId: normalized.layoutBarrierId,
            waitForLayout: target.waitForLayout
        });
        return { signal, deadlineEpochMs, selection };
    }

    #emitRealtimeSendOutcome(
        context: RealtimeSendContext,
        diagnostics: BlackBoxRallarRealtimeSendDiagnostics
    ): void {
        const summary = computeRealtimeSendSummary(diagnostics.results);
        const data = { ...context, peerIds: diagnostics.peerIds, health: diagnostics.health, summary };
        const statuses = summary.statuses;
        if (diagnostics.results.length === 0) {
            this.#input.diagnostics.emitDiagnostic(context, 'rallar.browser.realtime.peer_not_found', data);
        }
        if ((statuses.closed ?? 0) > 0) {
            this.#input.diagnostics.emitDiagnostic(context, 'rallar.browser.realtime.data_channel_not_open', data);
        }
        const attention = (statuses.queued ?? 0) + (statuses.dropped ?? 0) + (statuses.replaced ?? 0) +
            (statuses.closed ?? 0);
        if (attention > 0) {
            this.#input.diagnostics.emitDiagnostic(context, 'rallar.browser.realtime.send_result_attention', data);
        }
    }

    async #sendMessagesRtc(
        normalized: BlackBoxRallarSendInput,
        target: RtcMessageSendTarget
    ): Promise<BlackBoxRallarMessagesRtcSendDiagnostics> {
        const { config, lease, deadlineEpochMs, signal } = target;
        const request = toRtcSendRequest(normalized, config);
        const context = {
            roomId: request.roomId,
            roomRef: request.roomRef,
            typeId: request.typeId,
            topicId: request.topicId,
            contextId: request.contextId,
            resourceId: request.resourceId,
            minSnapshotVersion: request.minSnapshotVersion,
            ...blackBoxRallarScopeDiagnosticsOf(config, normalized),
            nextHopPeerIds: request.nextHopPeerIds
        };
        this.#input.diagnostics.emitDiagnostic(config, 'rallar.browser.messages.rtc.send_started', context);
        const handle = await this.#input.messages.rtc.send(request);
        this.#input.resources.assertCurrent(lease, LATE_SEND_MESSAGE);
        const outcome = await handle.wait({
            until: AL_DELIVERY_ADMITTED_STATES,
            timeoutMs: Math.max(0, deadlineEpochMs - this.#input.now()),
            signal
        });
        this.#input.resources.assertCurrent(lease, LATE_SEND_MESSAGE);
        const diagnostics: BlackBoxRallarMessagesRtcSendDiagnostics = {
            connection: config.connection,
            actor: config.actor,
            transport: 'messages.rtc',
            ...context,
            message: toDeliveryObservation(handle.msgId, outcome.lifecycle),
            health: this.#input.health.getLaneHealth(config)
        };
        this.#input.diagnostics.emitDiagnostic(config, 'rallar.browser.messages.rtc.send_completed', diagnostics);
        return diagnostics;
    }
}

function toRtcSendRequest(
    input: BlackBoxRallarSendInput,
    config: BlackBoxRallarConnectionConfig
): RallarRtcSendInput<RallarMessagePayload | undefined> {
    const defaults = config.rallar;
    return {
        typeId: input.typeId ?? resolveBlackBoxRallarTypeId(config),
        topicId: input.topicId ?? resolveBlackBoxRallarTopicId(config),
        roomId: input.roomId ?? config.roomId,
        roomRef: blackBoxRallarRoomRefOf(config, input),
        contextId: input.contextId ?? defaults.contextId,
        resourceId: input.resourceId ?? defaults.resourceId,
        minSnapshotVersion: input.minSnapshotVersion ?? defaults.minSnapshotVersion,
        nextHopPeerIds: input.nextHopPeerIds ?? input.peerIds ?? defaults.nextHopPeerIds ?? defaults.peerIds,
        payload: 'payload' in input ? input.payload : input.data,
        ttlHops: input.ttlHops ?? defaults.ttlHops,
        ttlMs: input.ttlMs ?? defaults.ttlMs,
        reliability: input.reliability ?? defaults.reliability,
        ack: input.ack ?? defaults.ack,
        ownership: input.ownership ?? defaults.ownership,
        seq: input.seq ?? defaults.seq,
        orderingKey: input.orderingKey ?? defaults.orderingKey,
        overlayId: input.overlayId ?? defaults.overlayId,
        fanoutLimit: input.fanoutLimit ?? defaults.fanoutLimit
    };
}

function resolveExplicitRealtimePeerIds(
    input: BlackBoxRallarSendInput,
    config: BlackBoxRallarConnectionConfig
): readonly string[] | undefined {
    if (input.peerIds) {
        return input.peerIds;
    }
    if (input.remotePeerId) {
        return [input.remotePeerId];
    }
    return config.remotePeerId ? [config.remotePeerId] : config.rallar.peerIds;
}

function computeRealtimeSendSummary(results: readonly RallarRealtimeSendResult[]): RealtimeSendSummary {
    const statuses: Record<string, number> = {};
    for (const entry of results) {
        statuses[entry.result.status] = (statuses[entry.result.status] ?? 0) + 1;
    }
    return {
        total: results.length,
        statuses,
        peerIds: results.map((entry) => entry.peerId),
        attentionResults: results.filter((entry) => entry.result.status !== 'sent')
    };
}
