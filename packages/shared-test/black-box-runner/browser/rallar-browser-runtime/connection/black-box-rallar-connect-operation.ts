import type { RallarBlackBoxAlmDiagnostics } from '@shared-test/rallar-bb-test/browser/diagnostic-recording/rallar-black-box-alm-diagnostics.ts';
import { BrowserActivity } from '@shared-web/browser/browser-activity.ts';
import {
    resolveRequiredRtcCaptureFailure,
    toBrowserRtcCaptureIntent
} from '@shared-web/browser/connection/browser-rtc-capture-intent.ts';
import { RallarRtcCaptureUnverifiedError } from '@shared-web/browser/connection/rallar-rtc-capture-unverified-error.ts';
import { watchPageInterruption } from '@shared-web/browser/connection/server-clock/watch-page-interruption.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';

import type {
    BlackBoxRallarConsoleDiagnostics,
    BlackBoxRallarRuntimeDiagnostics
} from '../black-box-rallar-diagnostics.ts';
import type {
    BlackBoxRallarConnectDiagnostics,
    BlackBoxRallarConnectionConfig
} from '../black-box-rallar-operation-contracts.ts';
import {
    blackBoxRallarConnectionOperationKeyOf,
    blackBoxRallarRoomRefOf,
    blackBoxRallarScopeDiagnosticsOf,
    blackBoxRallarScopeOf
} from '../black-box-rallar-operation-policy.ts';
import type { BlackBoxBrowserRallarRuntimeDependency } from '../browser-rallar-runtime-composition.ts';
import type { BlackBoxRallarFormationController } from '../formation/formation-controller.ts';
import type { BlackBoxRallarLifecycleOperationContext } from '../lifecycle-controller.ts';
import type { BlackBoxRallarTypedChannels } from '../messaging/black-box-rallar-typed-channels.ts';
import type { BlackBoxRallarAuthentication } from './black-box-rallar-authentication.ts';
import {
    isBlackBoxRallarTypedMessagesTransport,
    resolveBlackBoxRallarLaneId,
    resolveBlackBoxRallarMessageSelector,
    resolveBlackBoxRallarTopicId,
    resolveBlackBoxRallarTransport,
    resolveBlackBoxRallarTypeId,
    toBlackBoxRallarAuthenticationKey,
    toBlackBoxRallarSessionDiagnostic,
    toConnectedTargetRejection
} from './black-box-rallar-connection-policy.ts';
import type { BlackBoxRallarConnectionState } from './black-box-rallar-connection-state.ts';
import type { BlackBoxRallarConnectionSubscriptions } from './black-box-rallar-connection-subscriptions.ts';
import type { BlackBoxRallarHealthReader } from './black-box-rallar-health-reader.ts';
import type { BlackBoxRallarOrderedTrackRate } from './black-box-rallar-ordered-track-rate.ts';
import type { BlackBoxRallarPublicationLimits } from './black-box-rallar-publication-limits.ts';
import type { BlackBoxRallarVolatileLimits } from './black-box-rallar-volatile-limits.ts';
import { configureBlackBoxRallarConnection } from './configure-black-box-rallar-connection.ts';
import { BlackBoxRallarRoomJoin } from './room-entry/black-box-rallar-room-join.ts';
import { startBlackBoxRallarRejoin, type BlackBoxRallarWayBack } from './room-entry/start-black-box-rallar-rejoin.ts';

type LifecycleSubscriptions = Pick<
    BlackBoxRallarConnectionState.Value,
    'unsubscribeWsLifecycle' | 'unsubscribeRtcLifecycle' | 'unsubscribeFormationDiagnostics' | 'rejoin'
>;

interface ConnectionAttempt {
    readonly config: BlackBoxRallarConnectionConfig;
    readonly context: BlackBoxRallarLifecycleOperationContext;
    readonly requestedConfiguration: RtcSignalingDiagnostics.CaptureConfiguration | undefined;
    completion: BlackBoxBrowserRallarRuntimeDependency.ConnectCompletion | undefined;
    almDiagnostics: RallarBlackBoxAlmDiagnostics | undefined;
    phase: string;
    roomJoin: BlackBoxRallarRoomJoin | undefined;
    lifecycleSubscriptions: LifecycleSubscriptions | undefined;
    unsubscribeConsoleDiagnostics: (() => void) | undefined;
}

export namespace BlackBoxRallarConnectOperation {
    export interface Input {
        readonly rallar: BlackBoxBrowserRallarRuntimeDependency;
        readonly diagnostics: BlackBoxRallarRuntimeDiagnostics;
        readonly lifecycle: BlackBoxRallarConnectionState.Lifecycle;
        readonly connectionState: BlackBoxRallarConnectionState;
        readonly authentication: BlackBoxRallarAuthentication;
        readonly health: BlackBoxRallarHealthReader;
        readonly consoleDiagnostics: BlackBoxRallarConsoleDiagnostics<BlackBoxRallarConnectionConfig>;
        readonly formation: BlackBoxRallarFormationController;
        readonly typedChannels: BlackBoxRallarTypedChannels;
        readonly subscriptions: BlackBoxRallarConnectionSubscriptions;
        readonly volatileLimits: BlackBoxRallarVolatileLimits;
        readonly publicationLimits: BlackBoxRallarPublicationLimits;
        readonly orderedTrackRate: BlackBoxRallarOrderedTrackRate;
    }
}

export class BlackBoxRallarConnectOperation {
    readonly #input: BlackBoxRallarConnectOperation.Input;

    constructor(input: BlackBoxRallarConnectOperation.Input) {
        this.#input = input;
    }

    connect = (requested: BlackBoxRallarConnectionConfig): Promise<BlackBoxRallarConnectDiagnostics> => {
        const captured = toBrowserRtcCaptureIntent(requested.rallar);
        const config = {
            ...requested,
            rallar: {
                ...requested.rallar,
                rtcCaptureMode: captured.options.rtcCaptureMode,
                rtcCaptureContext: captured.options.rtcCaptureContext
            }
        };
        const { lifecycle, connectionState } = this.#input;
        const activeAuthentication = lifecycle.authenticationConfig();
        if (
            activeAuthentication &&
            toBlackBoxRallarAuthenticationKey(activeAuthentication) !== toBlackBoxRallarAuthenticationKey(config)
        ) {
            return lifecycle.waitForAuthentication().then(() => this.connect(config), () => this.connect(config));
        }
        const immediateRejection = toConnectedTargetRejection(connectionState.get(), config);
        if (immediateRejection) {
            return Promise.reject(immediateRejection);
        }
        return lifecycle.runConnect(blackBoxRallarConnectionOperationKeyOf(config), (context) => {
            const queuedRejection = toConnectedTargetRejection(connectionState.get(), config);
            return queuedRejection
                ? Promise.reject(queuedRejection)
                : this.#runConnect(config, context, captured.requestedConfiguration);
        });
    };

    async #runConnect(
        config: BlackBoxRallarConnectionConfig,
        context: BlackBoxRallarLifecycleOperationContext,
        requestedConfiguration: RtcSignalingDiagnostics.CaptureConfiguration | undefined
    ): Promise<BlackBoxRallarConnectDiagnostics> {
        const attempt: ConnectionAttempt = {
            config,
            context,
            requestedConfiguration,
            completion: undefined,
            almDiagnostics: undefined,
            phase: 'validate-config',
            roomJoin: undefined,
            lifecycleSubscriptions: undefined,
            unsubscribeConsoleDiagnostics: undefined
        };
        try {
            return await this.#connectAttempt(attempt);
        }
        catch (caught) {
            const error = toError(caught);
            this.#recordConnectionFailure(attempt, error);
            throw error;
        }
    }

    async #connectAttempt(attempt: ConnectionAttempt): Promise<BlackBoxRallarConnectDiagnostics> {
        const { config, context } = attempt;
        const { diagnostics, connectionState } = this.#input;
        if (!config.rallar.apiBaseUrl) {
            throw new Error('rallar.apiBaseUrl is required.');
        }
        diagnostics.emitRoutineDiagnostic(config, 'rallar.browser.connect_started');
        attempt.unsubscribeConsoleDiagnostics = this.#input.consoleDiagnostics.install(config);
        this.#prepareConnection(attempt);
        attempt.phase = 'auth';
        const session = connectionState.get()?.session ??
            (await this.#input.authentication.sessionForAuthentication(config));
        context.assertCurrent();
        diagnostics.emitDiagnostic(config, 'rallar.browser.authenticated', {
            clientId: session.clientId,
            sessionId: session.sessionId,
            username: session.username
        });
        const previousState = connectionState.get();
        this.#recordSessionChange(config, session, previousState);
        attempt.lifecycleSubscriptions = this.#installLifecycleDiagnostics(config);
        await this.#openConnectionOrComeBack(attempt);
        const state = this.#subscribeConnection(attempt, session);
        this.#input.subscriptions.stop({ state: previousState, config });
        if (isBlackBoxRallarTypedMessagesTransport(resolveBlackBoxRallarTransport(config))) {
            this.#input.typedChannels.subscribe(config);
        }
        connectionState.set(state);
        const connected = this.#toConnectDiagnostics(state, attempt);
        this.#assertAttemptEligible(attempt);
        diagnostics.emitDiagnostic(config, 'rallar.browser.connect_completed', connected);
        this.#assertAttemptEligible(attempt);
        return connected;
    }

    #prepareConnection(attempt: ConnectionAttempt): void {
        const { config } = attempt;
        const { diagnostics } = this.#input;
        const transport = resolveBlackBoxRallarTransport(config);
        const typedMessages = isBlackBoxRallarTypedMessagesTransport(transport);
        attempt.phase = 'transport-config';
        diagnostics.emitConnectPhaseStarted(config, attempt.phase, { transport });
        diagnostics.emitConnectPhaseCompleted(config, attempt.phase, {
            transport,
            laneId: transport === 'realtime' ? resolveBlackBoxRallarLaneId(config) : undefined,
            typeId: typedMessages ? resolveBlackBoxRallarTypeId(config) : undefined,
            topicId: typedMessages ? resolveBlackBoxRallarTopicId(config) : undefined
        });

        attempt.phase = 'configure';
        diagnostics.emitConnectPhaseStarted(config, attempt.phase, {
            apiBaseUrl: config.rallar.apiBaseUrl,
            ...blackBoxRallarScopeDiagnosticsOf(config)
        });
        this.#input.authentication.requireCredentialsForAuthenticationIdentityChange(config);
        const configured = configureBlackBoxRallarConnection({
            rallar: this.#input.rallar,
            diagnostics,
            volatileLimits: this.#input.volatileLimits,
            publicationLimits: this.#input.publicationLimits,
            orderedTrackRate: this.#input.orderedTrackRate,
            connectionState: this.#input.connectionState,
            config
        });
        diagnostics.emitConnectPhaseCompleted(config, attempt.phase, { defaults: configured.defaults });
    }

    /** As the games do: a connect that failed on a page hidden or offline meanwhile is left to the way back. */
    async #openConnectionOrComeBack(attempt: ConnectionAttempt): Promise<void> {
        if (attempt.config.rallar.rejoin !== 'after-suspension') {
            await this.#openConnection(attempt);
            return;
        }
        const interruption = watchPageInterruption(new BrowserActivity());
        try {
            await this.#openConnection(attempt);
        }
        catch (caught) {
            if (!interruption.stop()) {
                throw caught;
            }
            await this.#comeBack(attempt, toError(caught));
        }
        finally {
            interruption.stop();
        }
    }

    async #comeBack(attempt: ConnectionAttempt, failure: Error): Promise<void> {
        const { lifecycle, connectionState } = this.#input;
        // A close that ended the connect waits for it, so it must not start a way back.
        attempt.context.assertCurrent();
        const configuration = connectionState.configuration();
        const rejoin = this.#startRejoin(attempt);
        const interrupted = { error: failure, roomJoin: attempt.roomJoin?.toReport() };
        // The way back reports it, and its own joins after it, so a later failure of this connect must not.
        attempt.roomJoin = undefined;
        attempt.completion = await rejoin.comeBack(interrupted, lifecycle.operationSignal());
        this.#assertRtcAttemptEligible(attempt);
        if (configuration !== undefined) {
            // The connection that failed can have been bound already; the one the page came back with replaces it.
            connectionState.recordConfiguration(configuration);
        }
        attempt.almDiagnostics = connectionState.bindConfiguration(attempt.completion);
        this.#assertAttemptEligible(attempt);
    }

    #startRejoin(attempt: ConnectionAttempt): BlackBoxRallarWayBack {
        const { rallar, diagnostics } = this.#input;
        const rejoin = startBlackBoxRallarRejoin({ rallar, diagnostics, config: attempt.config });
        attempt.lifecycleSubscriptions = { ...attempt.lifecycleSubscriptions, rejoin };
        return rejoin;
    }

    async #openConnection(attempt: ConnectionAttempt): Promise<void> {
        const { config } = attempt;
        const { rallar, diagnostics, health } = this.#input;
        attempt.phase = 'rallar-connect';
        diagnostics.emitConnectPhaseStarted(config, attempt.phase, {
            timeoutMs: config.rallar.timeoutMs,
            dataChannelLanes: config.rallar.dataChannelLanes,
            ...health.getStatusDiagnostics(config)
        });
        attempt.completion = await rallar.connect({
            timeoutMs: config.rallar.timeoutMs,
            dataChannelLanes: config.rallar.dataChannelLanes,
            rtcCaptureMode: config.rallar.rtcCaptureMode,
            rtcCaptureContext: config.rallar.rtcCaptureContext
        });
        this.#assertRtcAttemptEligible(attempt);
        attempt.almDiagnostics = this.#input.connectionState.bindConfiguration(attempt.completion);
        this.#assertAttemptEligible(attempt);
        diagnostics.emitConnectPhaseCompleted(config, attempt.phase, {
            ...health.getStatusDiagnostics(config),
            ...(attempt.almDiagnostics === undefined ? {} : { almDiagnostics: attempt.almDiagnostics })
        });
        this.#assertAttemptEligible(attempt);
        if (!config.roomId) {
            return;
        }

        const roomContext = {
            roomId: config.roomId,
            roomRef: blackBoxRallarRoomRefOf(config),
            scope: blackBoxRallarScopeOf(config)
        };
        attempt.phase = 'room-join';
        diagnostics.emitConnectPhaseStarted(config, attempt.phase, roomContext);
        attempt.roomJoin = new BlackBoxRallarRoomJoin();
        await attempt.roomJoin.run(rallar.rooms, config.roomId, config, { timeoutMs: config.rallar.timeoutMs });
        this.#assertAttemptEligible(attempt);
        diagnostics.emitConnectPhaseCompleted(config, attempt.phase, {
            ...roomContext,
            roomJoin: attempt.roomJoin.toReport(),
            ...health.getStatusDiagnostics(config)
        });
    }

    #assertAttemptEligible(attempt: ConnectionAttempt): void {
        this.#assertRtcAttemptEligible(attempt);
        if (!this.#input.connectionState.verifiedConfiguration()) {
            throw new Error(
                'ALM recording policy is unverified for the acquired SDK connection; close and reinitialize before configuring.'
            );
        }
    }

    #assertRtcAttemptEligible(attempt: ConnectionAttempt): void {
        const rtcCapture: RtcSignalingDiagnostics.Readout<RtcSignalingDiagnostics.CaptureReceipt> =
            attempt.completion?.rtcCapture ?? { status: 'unavailable', reason: 'absent' };
        try {
            attempt.context.assertCurrent();
        }
        catch (caught) {
            if (attempt.requestedConfiguration) {
                throw new RallarRtcCaptureUnverifiedError({
                    requestedConfiguration: attempt.requestedConfiguration,
                    rtcCapture,
                    reason: 'operation-not-current'
                });
            }
            throw caught;
        }
        if (!attempt.requestedConfiguration) {
            return;
        }
        const reason = attempt.completion?.captureOwnershipFailure() ??
            resolveRequiredRtcCaptureFailure(attempt.requestedConfiguration, rtcCapture);
        if (reason) {
            throw new RallarRtcCaptureUnverifiedError({
                requestedConfiguration: attempt.requestedConfiguration,
                rtcCapture,
                reason
            });
        }
    }

    #subscribeConnection(
        attempt: ConnectionAttempt,
        session: BlackBoxRallarConnectionState.Session
    ): BlackBoxRallarConnectionState.Value {
        const { config } = attempt;
        const { diagnostics } = this.#input;
        const transport = resolveBlackBoxRallarTransport(config);
        const typedMessages = isBlackBoxRallarTypedMessagesTransport(transport);
        const phaseData = {
            laneId: transport === 'realtime' ? resolveBlackBoxRallarLaneId(config) : undefined,
            typeId: typedMessages ? resolveBlackBoxRallarTypeId(config) : undefined,
            topicId: typedMessages ? resolveBlackBoxRallarTopicId(config) : undefined
        };
        attempt.phase = transport === 'realtime' ? 'subscribe-realtime' : `subscribe-${transport}`;
        diagnostics.emitConnectPhaseStarted(config, attempt.phase, {
            ...phaseData,
            selector: transport === 'messages.rtc' ? resolveBlackBoxRallarMessageSelector(config) : undefined
        });
        const unsubscribeRealtime = this.#input.subscriptions.subscribeRealtime({ config, session });
        diagnostics.emitConnectPhaseCompleted(config, attempt.phase, {
            ...phaseData,
            ...this.#input.health.getStatusDiagnostics(config)
        });
        // Only a page that is connected and in its room can be suspended from them; a connect that fails after this
        // releases it with the attempt's other subscriptions. One that came back already has its way back.
        if (config.rallar.rejoin === 'after-suspension' && attempt.lifecycleSubscriptions?.rejoin === undefined) {
            this.#startRejoin(attempt);
        }
        return {
            config,
            session,
            unsubscribeRealtime,
            unsubscribeConsoleDiagnostics: attempt.unsubscribeConsoleDiagnostics,
            ...attempt.lifecycleSubscriptions
        };
    }

    #recordSessionChange(
        config: BlackBoxRallarConnectionConfig,
        session: BlackBoxRallarConnectionState.Session,
        previousState: BlackBoxRallarConnectionState.Value | undefined
    ): void {
        const { diagnostics } = this.#input;
        const expectedSessionId = config.rallar.expectedSessionId;
        if (expectedSessionId && expectedSessionId !== session.sessionId) {
            diagnostics.emitDiagnostic(config, 'rallar.browser.session.expected_mismatch', {
                expectedSessionId,
                actualSessionId: session.sessionId,
                username: session.username
            });
        }
        if (!previousState) {
            return;
        }
        const previous = {
            previousConnection: previousState.config.connection,
            previousRoomId: previousState.config.roomId
        };
        if (previousState.session.sessionId === session.sessionId) {
            diagnostics.emitDiagnostic(config, 'rallar.browser.session.duplicate_detected', {
                session: toBlackBoxRallarSessionDiagnostic(session),
                ...previous
            });
            return;
        }
        diagnostics.emitDiagnostic(config, 'rallar.browser.session.active_replaced', {
            previousSession: toBlackBoxRallarSessionDiagnostic(previousState.session),
            nextSession: toBlackBoxRallarSessionDiagnostic(session),
            ...previous
        });
    }

    /** The formation stream is room-scoped, so a connection that names no room installs none. */
    #installLifecycleDiagnostics(config: BlackBoxRallarConnectionConfig): LifecycleSubscriptions {
        const { rallar, diagnostics, formation } = this.#input;
        const roomRef = blackBoxRallarRoomRefOf(config);
        return {
            ...(roomRef ? { unsubscribeFormationDiagnostics: formation.installDiagnostics(roomRef) } : {}),
            unsubscribeWsLifecycle: rallar.ws.onLifecycle(
                (event) => diagnostics.emitLifecycleDiagnostic(config, 'rallar.browser.ws.lifecycle', event),
                { emitCurrent: true }
            ),
            unsubscribeRtcLifecycle: rallar.rtc.onLifecycle(
                (event) => diagnostics.emitLifecycleDiagnostic(config, 'rallar.browser.rtc.lifecycle', event),
                { emitCurrent: true }
            )
        };
    }

    #toConnectDiagnostics(
        state: BlackBoxRallarConnectionState.Value,
        attempt: ConnectionAttempt
    ): BlackBoxRallarConnectDiagnostics {
        const { config, session } = state;
        const { health } = this.#input;
        const transport = resolveBlackBoxRallarTransport(config);
        const typedMessages = isBlackBoxRallarTypedMessagesTransport(transport);
        return {
            ...(attempt.almDiagnostics === undefined ? {} : { almDiagnostics: attempt.almDiagnostics }),
            rtcCapture: attempt.completion?.rtcCapture ?? { status: 'unavailable', reason: 'absent' },
            status: 'connected',
            document: health.readDocument(),
            connection: config.connection,
            actor: config.actor,
            transport,
            roomId: config.roomId,
            ...blackBoxRallarScopeDiagnosticsOf(config),
            clientId: session.clientId,
            sessionId: session.sessionId,
            username: session.username,
            laneId: transport === 'realtime' ? resolveBlackBoxRallarLaneId(config) : undefined,
            typeId: typedMessages ? resolveBlackBoxRallarTypeId(config) : undefined,
            topicId: typedMessages ? resolveBlackBoxRallarTopicId(config) : undefined,
            wsStatus: health.getWsStatus(),
            rtcStatus: health.getRtcStatus(config),
            health: health.getLaneHealth(config)
        };
    }

    #recordConnectionFailure(attempt: ConnectionAttempt, error: Error): void {
        const { config, phase } = attempt;
        attempt.lifecycleSubscriptions?.rejoin?.stop();
        attempt.lifecycleSubscriptions?.unsubscribeFormationDiagnostics?.();
        attempt.lifecycleSubscriptions?.unsubscribeRtcLifecycle?.();
        attempt.lifecycleSubscriptions?.unsubscribeWsLifecycle?.();
        attempt.unsubscribeConsoleDiagnostics?.();
        this.#input.diagnostics.emitError({
            config,
            topic: 'rallar.browser.connect.phase_failed',
            error,
            data: toFailedPhase(attempt)
        });
        this.#input.diagnostics.emitError({ config, topic: 'rallar.browser.connect_failed', error, data: { phase } });
    }
}

/** Only a join that failed is part of the failure: one that succeeded was reported when its phase completed. */
function toFailedPhase({ phase, roomJoin }: ConnectionAttempt): object {
    return { phase, ...(phase === 'room-join' ? { roomJoin: roomJoin?.toReport() } : {}) };
}
