import { hasApiErrorStatus } from '@shared-web/browser/api/http-error.ts';

import type { BlackBoxRallarConnectionConfig } from '../../black-box-rallar-operation-contracts.ts';
import { blackBoxRallarScopeOf } from '../../black-box-rallar-operation-policy.ts';
import type { BlackBoxBrowserRallarRuntimeDependency } from '../../browser-rallar-runtime-composition.ts';

/** What ends each request of a join: the connect states a time, its way back ends an attempt by its signal. */
type RoomJoinBound = { readonly timeoutMs: number | undefined; } | { readonly signal: AbortSignal; };

/** How the server answered the requests of one room join. */
export interface BlackBoxRallarRoomJoinReport {
    readonly answered503: number;
    /** The 503 answers after which the same request was sent again. */
    readonly askedAgain: number;
    /** From the first request to the join's end, every repeat among it. */
    readonly durationMs: number;
}

/**
 * One room join, of a connect or of its way back. The server answers 503 when a request outlasts its wait, and the work
 * can still complete: the library asks again with the same request id, up to the attempts the connect states, and after
 * no other refusal.
 */
export class BlackBoxRallarRoomJoin {
    readonly #startedAtMs = performance.now();
    #answered503 = 0;
    #askedAgain = 0;

    async run(
        rooms: BlackBoxBrowserRallarRuntimeDependency['rooms'],
        roomId: string,
        config: BlackBoxRallarConnectionConfig,
        bound: RoomJoinBound
    ): Promise<void> {
        const { rtcCaptureMode, rtcCaptureContext, roomJoinAttempts } = config.rallar;
        try {
            await rooms.join(roomId, {
                ...bound,
                scope: blackBoxRallarScopeOf(config),
                rtcCaptureMode,
                rtcCaptureContext,
                ...(roomJoinAttempts === undefined
                    ? {}
                    : { maxAttempts: roomJoinAttempts, shouldRetry: this.#shouldAskAgain })
            });
        }
        catch (caught) {
            // The library asks for no answer on the last attempt.
            this.#answered503 += Number(caught instanceof Error && hasApiErrorStatus(caught, 503));
            throw caught;
        }
    }

    toReport(): BlackBoxRallarRoomJoinReport {
        return {
            answered503: this.#answered503,
            askedAgain: this.#askedAgain,
            durationMs: Math.round(performance.now() - this.#startedAtMs)
        };
    }

    #shouldAskAgain = (error: Error): boolean => {
        const answered503 = hasApiErrorStatus(error, 503);
        this.#answered503 += Number(answered503);
        this.#askedAgain += Number(answered503);
        return answered503;
    };
}
