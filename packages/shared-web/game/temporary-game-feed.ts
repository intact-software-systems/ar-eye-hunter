import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { tryRunInIntervals } from '@shared/resilience/try-with-policy.ts';

import { sendApiHttpRequest } from '../browser/api/send-api-http-request.ts';
import { rallar } from '../browser/rallar.ts';
import type { TemporaryGameSeat } from './temporary-game-seat.ts';

export interface TemporaryGameSnapshot<T> {
    readonly revision: number;
    readonly view: T;
}

interface ActionAttempt {
    readonly requestId: string;
    readonly action: object;
    readonly revision: number;
}

export interface TemporaryGameObservation<T> {
    readonly snapshot: TemporaryGameSnapshot<T> | undefined;
    readonly pending: boolean;
    readonly retry: boolean;
    readonly error: string | undefined;
}

export interface TemporaryGameFeedOptions<T> {
    readonly seat: TemporaryGameSeat;
    readonly decodeView: (value: ApiJsonValue) => T;
    readonly publish: (observation: TemporaryGameObservation<T>) => void;
    readonly received?: (view: T, action: object) => boolean;
}

/** One mounted guest session. A response can only replace the read that launched it. */
export class TemporaryGameFeed<T> {
    private readonly options: TemporaryGameFeedOptions<T>;
    private readonly path: string;
    private readonly lifetime = new AbortController();
    private readController: AbortController | undefined;
    private snapshot: TemporaryGameSnapshot<T> | undefined;
    private attempt: ActionAttempt | undefined;
    private pending = false;
    private error: string | undefined;
    private unsubscribe: (() => void) | undefined;

    constructor(options: TemporaryGameFeedOptions<T>) {
        this.options = options;
        const { applicationId, workspaceId, groupId } = options.seat.roomRef;
        this.path = '/api/games/' + [applicationId, workspaceId, groupId].map(encodeURIComponent).join('/');
    }

    start() {
        const signal = this.lifetime.signal;
        document.addEventListener('visibilitychange', this.visibility, { signal });
        this.unsubscribe = rallar.auth.onChange(this.visibility);
        void tryRunInIntervals({
            signal,
            intervalMsecs: 1250,
            maxAttempts: 1,
            retryIntervalMsecs: 0,
            handler: () => this.refresh()
        })
            .catch(() => {
                if (!signal.aborted) {
                    this.clear();
                }
            });
    }

    stop() {
        this.lifetime.abort();
        this.unsubscribe?.();
        this.readController?.abort();
    }

    send(action: object) {
        if (!this.snapshot || this.attempt || this.pending || !this.active()) {
            return;
        }
        this.attempt = { requestId: crypto.randomUUID(), action, revision: this.snapshot.revision };
        void this.submit(this.attempt);
    }

    retry() {
        if (this.snapshot && this.attempt && !this.pending && this.active()) {
            void this.submit(this.attempt);
        }
    }

    private readonly visibility = () => {
        this.clear();
        void this.refresh();
    };

    private active() {
        const session = rallar.session();
        return !this.lifetime.signal.aborted && !document.hidden &&
            session?.sessionId === this.options.seat.sessionId &&
            !!session.guestRoom && isSameGroupRef(this.options.seat.roomRef, session.guestRoom);
    }

    private clear() {
        this.readController?.abort();
        this.snapshot = undefined;
        this.publish();
    }

    private publish() {
        if (!this.lifetime.signal.aborted) {
            this.options.publish({
                snapshot: this.snapshot,
                pending: this.pending,
                retry: !!this.attempt && !this.pending,
                error: this.error
            });
        }
    }

    private async refresh() {
        if (!this.active() || this.pending || (this.readController && !this.readController.signal.aborted)) {
            return;
        }
        const controller = new AbortController();
        this.readController = controller;
        try {
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
            const value = await sendApiHttpRequest<undefined, ApiJsonValue>({
                baseUrl: location.origin,
                path: this.path,
                method: 'GET',
                body: undefined,
                options: { signal }
            });
            if (controller.signal.aborted || !this.active()) {
                return;
            }
            if (
                !isApiJsonObject(value) || typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision)
            ) {
                throw new Error('Invalid revision');
            }
            const view = this.options.decodeView(value.view);
            this.snapshot = { revision: value.revision, view };
            if (this.attempt && this.options.received?.(view, this.attempt.action)) {
                this.attempt = undefined;
                this.error = undefined;
            }
            this.publish();
        }
        catch {
            if (!controller.signal.aborted) {
                this.clear();
            }
        }
        finally {
            if (controller === this.readController) {
                this.readController = undefined;
            }
        }
    }

    private async submit(attempt: ActionAttempt) {
        this.readController?.abort();
        this.pending = true;
        this.error = undefined;
        this.publish();
        try {
            const result = await sendApiHttpRequest<object, ApiJsonValue>({
                baseUrl: location.origin,
                path: toApiMutationRequestPath(this.path, attempt.requestId),
                method: 'POST',
                body: { revision: attempt.revision, action: attempt.action },
                options: { signal: AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(8000)]) }
            });
            if (!isApiJsonObject(result) || (result.error !== null && typeof result.error !== 'string')) {
                throw new TypeError('Invalid game reply');
            }
            this.attempt = undefined;
            this.error = result.error ?? undefined;
        }
        catch {
            this.error = 'No confirmation. Check the refreshed game before retrying.';
        }
        this.pending = false;
        await this.refresh();
    }
}
