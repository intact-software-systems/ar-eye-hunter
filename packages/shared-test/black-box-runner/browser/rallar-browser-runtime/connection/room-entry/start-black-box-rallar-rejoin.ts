import {
    startRejoinAfterSuspension,
    type RejoinAfterSuspension
} from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import type { RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import { isLostConnectionEnd } from '@shared-web/browser/session/is-lost-connection-end.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { BlackBoxRallarRuntimeDiagnostics } from '../../black-box-rallar-diagnostics.ts';
import type { BlackBoxRallarConnectionConfig } from '../../black-box-rallar-operation-contracts.ts';
import type { BlackBoxBrowserRallarRuntimeDependency } from '../../browser-rallar-runtime-composition.ts';

import { BlackBoxRallarRoomJoin, type BlackBoxRallarRoomJoinReport } from './black-box-rallar-room-join.ts';

namespace BlackBoxRallarRejoin {
    export interface Input {
        readonly rallar: Pick<BlackBoxBrowserRallarRuntimeDependency, 'connect' | 'status' | 'rooms' | 'ws'>;
        readonly diagnostics: Pick<BlackBoxRallarRuntimeDiagnostics, 'emitDiagnostic' | 'emitError'>;
        readonly config: BlackBoxRallarConnectionConfig;
    }

    /**
     * `rejoin` when an attempt found the page idle and connected it; `operation` when something else on the page had, as
     * a send does, which connects first.
     */
    export type ConnectedBy = 'rejoin' | 'operation';

    /** A first connect that failed while its page was hidden or offline, and its room join where it had come to it. */
    export interface InterruptedConnect {
        readonly error: Error;
        readonly roomJoin: BlackBoxRallarRoomJoinReport | undefined;
    }

    export interface AttemptFailure {
        readonly attempt: number;
        readonly error: Error;
        /** The attempt's room join, where it had come to it. */
        readonly roomJoin?: BlackBoxRallarRoomJoinReport | undefined;
    }

    export type Failure = InterruptedConnect | AttemptFailure;
}

export interface BlackBoxRallarWayBack extends RejoinAfterSuspension {
    /**
     * Starts the way back of an interrupted first connect, and resolves once the page is connected and in its room.
     * Rejects when the way back gives up or the signal aborts.
     */
    comeBack(
        interrupted: BlackBoxRallarRejoin.InterruptedConnect,
        signal: AbortSignal
    ): Promise<BlackBoxBrowserRallarRuntimeDependency.ConnectCompletion>;
}

/**
 * The games' way back for a page whose connect states `rejoin: 'after-suspension'`. It calls the product's connect and
 * room join, never the runtime's own `connect`, which refuses a second connection of one configuration.
 */
export function startBlackBoxRallarRejoin(input: BlackBoxRallarRejoin.Input): BlackBoxRallarWayBack {
    const rejoin = new BlackBoxRallarRejoin(input);
    const unsubscribe = input.rallar.ws.onLifecycle(rejoin.recordLifecycle, { emitCurrent: false });
    const wayBack = startRejoinAfterSuspension({
        ws: input.rallar.ws,
        // The page's recipe goes on sending: a send that connects first is one of the two returns told apart.
        suspended: () => undefined,
        rejoin: rejoin.attempt,
        failed: rejoin.recordGaveUp
    });
    return {
        resume: () => {
            rejoin.recordResume();
            wayBack.resume();
        },
        comeBack: async (interrupted, signal) => {
            const returned = rejoin.awaitReturn(interrupted, signal);
            wayBack.resume();
            return await returned;
        },
        stop: () => {
            unsubscribe();
            wayBack.stop();
        }
    };
}

class BlackBoxRallarRejoin {
    readonly #input: BlackBoxRallarRejoin.Input;
    /** Counts on through every disconnect of one connect, so an attempt that ends late is not read as a later one. */
    #attempts = 0;
    #disconnected = false;
    #connectedBy: BlackBoxRallarRejoin.ConnectedBy | undefined;
    /** The attempt whose own connect is under way. */
    #connecting: AbortSignal | undefined;
    /** Present once a first connect waits for the page's return. */
    #firstReturn: PromiseWithResolvers<BlackBoxBrowserRallarRuntimeDependency.ConnectCompletion> | undefined;

    constructor(input: BlackBoxRallarRejoin.Input) {
        this.#input = input;
    }

    recordLifecycle = (event: RallarWsLifecycleEvent): void => {
        if (event.kind === 'disconnected') {
            this.#disconnected = true;
            this.#emit('disconnected', {
                reason: event.reason,
                rejoins: isLostConnectionEnd(event)
            });
        }
        if (event.kind === 'connected' && this.#disconnected) {
            this.#disconnected = false;
            this.#connectedBy = this.#connecting === undefined ? 'operation' : 'rejoin';
            this.#emit('connected', { connectedBy: this.#connectedBy });
        }
    };

    recordResume(): void {
        this.#emit('resume_requested', {});
    }

    async awaitReturn(
        interrupted: BlackBoxRallarRejoin.InterruptedConnect,
        signal: AbortSignal
    ): Promise<BlackBoxBrowserRallarRuntimeDependency.ConnectCompletion> {
        this.#emitError('connect_interrupted', interrupted);
        const returned = Promise.withResolvers<BlackBoxBrowserRallarRuntimeDependency.ConnectCompletion>();
        this.#firstReturn = returned;
        const abort = (): void => returned.reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        try {
            return await returned.promise;
        }
        finally {
            signal.removeEventListener('abort', abort);
        }
    }

    recordGaveUp = (error: Error): void => {
        this.#emitError('gave_up', { attempt: this.#attempts, error });
        this.#firstReturn?.reject(error);
    };

    attempt = async (signal: AbortSignal): Promise<void> => {
        this.#attempts += 1;
        const attempt = this.#attempts;
        const connectState = this.#input.rallar.status();
        this.#emit('attempt_started', { attempt, connectState });
        if (connectState === 'idle') {
            this.#connecting = signal;
        }
        let completion: BlackBoxBrowserRallarRuntimeDependency.ConnectCompletion;
        let roomJoin: BlackBoxRallarRoomJoin | undefined;
        try {
            completion = await this.#connect(signal);
            if (this.#input.config.roomId) {
                roomJoin = new BlackBoxRallarRoomJoin();
                await roomJoin.run(this.#input.rallar.rooms, this.#input.config.roomId, this.#input.config, { signal });
                signal.throwIfAborted();
            }
        }
        catch (caught) {
            const error = toError(caught);
            this.#emitError('attempt_failed', { attempt, error, roomJoin: roomJoin?.toReport() });
            throw error;
        }
        finally {
            if (this.#connecting === signal) {
                this.#connecting = undefined;
            }
        }
        this.#emit('completed', { attempt, connectedBy: this.#connectedBy, roomJoin: roomJoin?.toReport() });
        this.#firstReturn?.resolve(completion);
    };

    /** States no `timeoutMs`, as the games state none: the product ends an attempt itself. */
    async #connect(signal: AbortSignal): Promise<BlackBoxBrowserRallarRuntimeDependency.ConnectCompletion> {
        const { rallar, config } = this.#input;
        const completion = await rallar.connect({
            signal,
            dataChannelLanes: config.rallar.dataChannelLanes,
            rtcCaptureMode: config.rallar.rtcCaptureMode,
            rtcCaptureContext: config.rallar.rtcCaptureContext
        });
        signal.throwIfAborted();
        return completion;
    }

    #emit(step: string, data: object): void {
        this.#input.diagnostics.emitDiagnostic(this.#input.config, `rallar.browser.rejoin.${step}`, data);
    }

    #emitError(step: string, { error, ...data }: BlackBoxRallarRejoin.Failure): void {
        this.#input.diagnostics.emitError({
            config: this.#input.config,
            topic: `rallar.browser.rejoin.${step}`,
            error,
            data
        });
    }
}
