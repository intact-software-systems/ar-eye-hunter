import {
    startRejoinAfterSuspension,
    type RejoinAfterSuspension
} from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import type { RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import { SERVER_CLOCK_ENDED_REASON_PREFIX } from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { BlackBoxRallarRuntimeDiagnostics } from '../black-box-rallar-diagnostics.ts';
import type { BlackBoxRallarConnectionConfig } from '../black-box-rallar-operation-contracts.ts';
import { blackBoxRallarScopeOf } from '../black-box-rallar-operation-policy.ts';
import type { BlackBoxBrowserRallarRuntimeDependency } from '../browser-rallar-runtime-composition.ts';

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
}

/**
 * The games' way back for a page whose connect states `rejoin: 'after-suspension'`. It calls the product's connect and
 * room join, never the runtime's own `connect`, which refuses a second connection of one configuration.
 */
export function startBlackBoxRallarRejoin(input: BlackBoxRallarRejoin.Input): RejoinAfterSuspension {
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

    constructor(input: BlackBoxRallarRejoin.Input) {
        this.#input = input;
    }

    recordLifecycle = (event: RallarWsLifecycleEvent): void => {
        if (event.kind === 'disconnected') {
            this.#disconnected = true;
            this.#emit('disconnected', {
                reason: event.reason,
                rejoins: event.reason?.startsWith(SERVER_CLOCK_ENDED_REASON_PREFIX) === true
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

    recordGaveUp = (error: Error): void => {
        this.#emitError('gave_up', { attempt: this.#attempts, error });
    };

    attempt = async (signal: AbortSignal): Promise<void> => {
        this.#attempts += 1;
        const attempt = this.#attempts;
        const connectState = this.#input.rallar.status();
        this.#emit('attempt_started', { attempt, connectState });
        if (connectState === 'idle') {
            this.#connecting = signal;
        }
        try {
            await this.#connectAndJoin(signal);
        }
        catch (caught) {
            const error = toError(caught);
            this.#emitError('attempt_failed', { attempt, error });
            throw error;
        }
        finally {
            if (this.#connecting === signal) {
                this.#connecting = undefined;
            }
        }
        this.#emit('completed', { attempt, connectedBy: this.#connectedBy });
    };

    /** States no `timeoutMs`, as the games state none: the product ends an attempt itself. */
    async #connectAndJoin(signal: AbortSignal): Promise<void> {
        const { rallar, config } = this.#input;
        const capture = {
            rtcCaptureMode: config.rallar.rtcCaptureMode,
            rtcCaptureContext: config.rallar.rtcCaptureContext
        };
        await rallar.connect({ signal, dataChannelLanes: config.rallar.dataChannelLanes, ...capture });
        signal.throwIfAborted();
        if (config.roomId) {
            await rallar.rooms.join(config.roomId, { signal, scope: blackBoxRallarScopeOf(config), ...capture });
            signal.throwIfAborted();
        }
    }

    #emit(step: string, data: object): void {
        this.#input.diagnostics.emitDiagnostic(this.#input.config, `rallar.browser.rejoin.${step}`, data);
    }

    #emitError(step: string, { attempt, error }: { readonly attempt: number; readonly error: Error; }): void {
        this.#input.diagnostics.emitError({
            config: this.#input.config,
            topic: `rallar.browser.rejoin.${step}`,
            error,
            data: { attempt }
        });
    }
}
