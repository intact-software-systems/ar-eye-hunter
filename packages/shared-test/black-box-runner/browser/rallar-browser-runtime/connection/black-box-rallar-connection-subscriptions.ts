import type { BlackBoxRallarRuntimeDiagnostics } from '../black-box-rallar-diagnostics.ts';
import type { BlackBoxRallarConnectionConfig } from '../black-box-rallar-operation-contracts.ts';
import { blackBoxRallarScopeDiagnosticsOf } from '../black-box-rallar-operation-policy.ts';
import type { BlackBoxBrowserRallarRuntimeDependency } from '../browser-rallar-runtime-composition.ts';
import type { BlackBoxRallarMessagingResourceController } from '../messaging/create-black-box-rallar-messaging-resource-controller.ts';
import {
    resolveBlackBoxRallarLaneId,
    resolveBlackBoxRallarTransport
} from './black-box-rallar-connection-policy.ts';
import type { BlackBoxRallarConnectionState } from './black-box-rallar-connection-state.ts';

export namespace BlackBoxRallarConnectionSubscriptions {
    export interface Input {
        readonly rallar: BlackBoxBrowserRallarRuntimeDependency;
        readonly diagnostics: BlackBoxRallarRuntimeDiagnostics;
        readonly messagingResources: Pick<
            BlackBoxRallarMessagingResourceController,
            'cleanupWsSubscriptions' | 'cleanupTopicSubscriptions'
        >;
    }

    export interface Subscription {
        readonly config: BlackBoxRallarConnectionConfig;
        readonly session: BlackBoxRallarConnectionState.Session;
    }

    export interface Stop {
        readonly state: BlackBoxRallarConnectionState.Value | undefined;
        /** Absent when a close knows no connection, so the stop is recorded nowhere. */
        readonly config: BlackBoxRallarConnectionConfig | undefined;
    }
}

/** Owns the inbound message subscriptions a connection holds and their release on replacement or close. */
export class BlackBoxRallarConnectionSubscriptions {
    readonly #input: BlackBoxRallarConnectionSubscriptions.Input;

    constructor(input: BlackBoxRallarConnectionSubscriptions.Input) {
        this.#input = input;
    }

    subscribeRealtime(subscription: BlackBoxRallarConnectionSubscriptions.Subscription): (() => void) | undefined {
        const { config, session } = subscription;
        const transport = resolveBlackBoxRallarTransport(config);
        if (transport !== 'realtime') {
            return undefined;
        }
        return this.#input.rallar.realtime.onJson(resolveBlackBoxRallarLaneId(config), (message) => {
            this.#input.diagnostics.emit({
                kind: 'message',
                topic: 'rallar.browser.realtime.message',
                connection: config.connection,
                actor: config.actor,
                transport,
                roomId: config.roomId,
                ...blackBoxRallarScopeDiagnosticsOf(config),
                laneId: message.laneId,
                peerId: session.sessionId,
                remotePeerId: message.peerId,
                data: message.data
            });
        });
    }

    /** The console-warning restore runs but is not counted as a stopped subscription. */
    stop(stop: BlackBoxRallarConnectionSubscriptions.Stop): number {
        const { state, config } = stop;
        const counted = [
            state?.unsubscribeRealtime,
            state?.unsubscribeRtcLifecycle,
            state?.unsubscribeFormationDiagnostics,
            state?.unsubscribeWsLifecycle,
            state?.rejoin?.stop
        ].filter((unsubscribe): unsubscribe is () => void => unsubscribe !== undefined);
        let unsubscribed = 0;
        for (const unsubscribe of counted) {
            unsubscribe();
            unsubscribed += 1;
        }
        state?.unsubscribeConsoleDiagnostics?.();
        unsubscribed += this.#input.messagingResources.cleanupWsSubscriptions();
        unsubscribed += this.#input.messagingResources.cleanupTopicSubscriptions();
        if (unsubscribed > 0 && config) {
            this.#input.diagnostics.emitDiagnostic(config, 'rallar.browser.cleanup.unsubscribe_completed', {
                unsubscribed
            });
        }
        return unsubscribed;
    }
}
