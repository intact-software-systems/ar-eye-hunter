import type { AuthSession } from '@shared/api/api-config.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { ThrottledFlush } from '@shared/resilience/timing/throttled-flush.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { toAuthSessionKey } from '../auth/to-auth-session-key.ts';
import { toRequestFailureMessage, toSessionEndMessage, toSessionEndNotice } from '../auth/to-session-end-message.ts';
import type { BrowserActivity } from '../browser-activity.ts';
import type { RallarRoomEntry } from '../rooms/entry/rallar-room-entry.ts';
import type { RallarAuthState } from '../session/rallar-auth-facade.ts';
import { ApiHttpError } from './http-error.ts';
import { isDefinitiveApiMutationFailure } from './is-definitive-api-mutation-failure.ts';
import { isRetryableApiViewFailure } from './read-api-view.ts';

export namespace AuthenticatedResource {
    export interface State<View> {
        readonly view: View | null;
        readonly busy: boolean;
        readonly retryPending: boolean;
        readonly error: string | null;
    }
    export interface ReadInput {
        readonly scope: StateScope;
        readonly session: AuthSession;
        readonly signal: AbortSignal;
    }
    export interface ChangeInput<Request> extends ReadInput {
        readonly request: Request;
        readonly requestId: string;
    }
    export interface Pending<Request> {
        readonly request: Request;
        readonly requestId: string;
    }
    /** Adapters validate account, scope and command binding before accepting any response. */
    export interface Api<View, Request> {
        read(input: ReadInput): Promise<View>;
        /** A view whose adapter separates transport and decoding failures can narrow automatic recovery. */
        readonly shouldRetryRead?: (error: Error) => boolean;
        /** A composite view may keep a current directory when its selected resource failed to load. */
        shouldRetryPartialRead?(view: View): boolean;
        change(input: ChangeInput<Request>): Promise<string | null>;
    }
    export interface Dependencies {
        readonly auth: RallarRoomEntry.Auth;
        readonly activity: Pick<BrowserActivity, 'isActive' | 'onChange'>;
        readonly timers: Timers;
        readonly createId: () => string;
    }
    export interface Config {
        readonly scope: StateScope;
        /** `read` re-reads the view after a committed change; `stream` receives it on the subscribed refresh. */
        readonly changeResult: 'read' | 'stream';
        /** Read-only consent views must remove stale entries before recovery and whenever activity pauses. */
        readonly discardOnRefresh?: true;
        subscribeRefresh(listener: () => Promise<void>): () => void;
    }
}

/** A read that failed on the way, a timeout, a lost connection or an overloaded server, is read again after this wait. */
const READ_RETRY_BACKOFF: FailureBackoff.Config = { baseMs: 1000, maxMs: 30_000 };

/** Owns private HTTP view lifetime and exact command recovery across browser authentication changes. */
export class AuthenticatedResource<View, Request> {
    private readonly dependencies: AuthenticatedResource.Dependencies;
    private readonly config: AuthenticatedResource.Config;
    private readonly api:
        & Omit<AuthenticatedResource.Api<View, Request>, 'change'>
        & Partial<Pick<AuthenticatedResource.Api<View, Request>, 'change'>>;
    private readonly notifications = new SynchronousNotifications<AuthenticatedResource.State<View>>((error) =>
        console.error('Authenticated resource listener failed', error)
    );
    private reads: ThrottledFlush | null = null;
    private readonly readRetries = new FailureBackoff(READ_RETRY_BACKOFF);
    private cancelReadRetry: (() => void) | null = null;
    private readRevision = -1;
    private subscriptions: SubscriptionScope | null = null;
    private controller = new AbortController();
    private revision = 0;
    /** The session of the last start or auth change. */
    private session: AuthSession | undefined;
    /** Kept until another sign-in, so a resource started again without a session still says why it has no view. */
    private sessionEndNotice: string | null = null;
    private pending: AuthenticatedResource.Pending<Request> | null = null;
    private state: AuthenticatedResource.State<View> = { view: null, busy: false, retryPending: false, error: null };
    /** A later read clears only a failed read's error; an operation's error stays until the next operation. */
    private errorFromRead = false;
    private readFailure: Error | undefined;

    constructor(
        dependencies: AuthenticatedResource.Dependencies,
        config: AuthenticatedResource.Config,
        api: [Request] extends [never] ? Omit<AuthenticatedResource.Api<View, Request>, 'change'> :
            AuthenticatedResource.Api<View, Request>
    ) {
        this.dependencies = dependencies;
        this.config = config;
        this.api = api;
    }

    getState(): AuthenticatedResource.State<View> {
        return this.state;
    }

    /** Why the last read failed; undefined once one succeeds. */
    getReadFailure(): Error | undefined {
        return this.readFailure;
    }

    onChange(listener: (state: AuthenticatedResource.State<View>) => void): () => void {
        return this.notifications.subscribeAndNotify(listener, this.state).unsubscribe;
    }

    start(): Promise<void> {
        if (this.subscriptions === null) {
            this.subscriptions = new SubscriptionScope();
            this.observeStartSession();
            this.subscriptions.add(
                this.dependencies.auth.onChange((state) => this.authenticationChanged(state), { emitCurrent: false })
            );
            const refresh = () => this.refreshIfActive();
            this.subscriptions.add(this.dependencies.activity.onChange(refresh));
            this.subscriptions.add(this.config.subscribeRefresh(refresh));
            if (this.sessionEndNotice !== null) {
                this.publishEmpty();
            }
        }
        return this.dependencies.activity.isActive() ? this.readLatest() : Promise.resolve();
    }

    private refreshIfActive(): Promise<void> {
        if (this.config.discardOnRefresh && !this.api.change) {
            this.invalidate();
        }
        return this.dependencies.activity.isActive() ? this.readLatest() : Promise.resolve();
    }

    stop(): void {
        const subscriptions = this.subscriptions;
        this.subscriptions = null;
        try {
            subscriptions?.unsubscribe();
        }
        finally {
            this.invalidate();
        }
    }

    /** A requested refresh also dismisses an idle operation's error; background reads keep it. */
    refresh(): Promise<void> {
        if (this.config.discardOnRefresh && !this.api.change) {
            return this.refreshIfActive();
        }
        if (!this.state.busy && !this.errorFromRead && this.state.error !== null) {
            this.publish({ ...this.state, error: null });
        }
        return this.readLatest();
    }

    private readLatest(): Promise<void> {
        const revision = this.revision;
        if (this.attempt() === null) {
            return Promise.resolve();
        }
        if (this.reads === null || this.readRevision !== revision) {
            const previous = this.reads;
            this.readRevision = revision;
            this.reads = new ThrottledFlush({
                timers: this.dependencies.timers,
                write: async () => {
                    const current = this.attempt();
                    if (current !== null && this.dependencies.activity.isActive()) {
                        await this.readCurrent(current, revision);
                    }
                }
            }, { minIntervalMs: 0, firstMarkDelayMs: 0 });
            void previous?.stop();
        }
        const covered = this.reads.mark();
        void this.reads.drain();
        return covered;
    }

    /** The owner's read input changed: reads of the previous input are superseded by one current read. */
    refreshForNewInput(): Promise<void> {
        this.revision++;
        return this.readLatest();
    }

    act(request: Request): Promise<void> {
        return this.state.busy || this.pending !== null
            ? Promise.resolve()
            : this.send({ request: structuredClone(request), requestId: this.dependencies.createId() });
    }

    retry(): Promise<void> {
        return this.pending === null || this.state.busy ? Promise.resolve() : this.send(this.pending);
    }

    /**
     * Sends a request that may not wait or be dropped. It gives up the operation that runs and takes the place of one that
     * awaits a retry. The server may still get that other one, also later, so it has to refuse it or make it harmless.
     * False when nothing could be sent, because the resource stopped or nobody is signed in.
     */
    protected async supersede(request: Request): Promise<boolean> {
        if (this.attempt() === null) {
            return false;
        }
        this.abortRequests();
        await this.send({ request, requestId: this.dependencies.createId() });
        return true;
    }

    protected beginOperation(): AuthenticatedResource.ReadInput | null {
        const attempt = this.attempt();
        if (attempt === null || this.state.busy || this.pending !== null) {
            return null;
        }
        this.revision++;
        this.publish({ ...this.state, busy: true, error: null });
        return this.current(attempt) ? attempt : null;
    }

    protected finishOperation(attempt: AuthenticatedResource.ReadInput): void {
        if (this.current(attempt)) {
            this.publish({ ...this.state, busy: false, retryPending: this.pending !== null });
        }
    }

    protected setError(error: string | null): void {
        this.errorFromRead = false;
        this.publish({ ...this.state, error });
    }

    protected current(attempt: AuthenticatedResource.ReadInput): boolean {
        return this.subscriptions !== null && !attempt.signal.aborted &&
            this.authKey() === toAuthSessionKey(attempt.session);
    }

    protected resolveReadView(view: View, _attempt: AuthenticatedResource.ReadInput): View {
        return view;
    }

    protected publishStreamView(attempt: AuthenticatedResource.ReadInput, view: View): void {
        if (this.current(attempt) && this.dependencies.activity.isActive()) {
            this.publish({ ...this.state, view });
        }
    }

    #isCurrentRead(attempt: AuthenticatedResource.ReadInput, revision: number): boolean {
        return this.current(attempt) && revision === this.revision;
    }

    private async readCurrent(attempt: AuthenticatedResource.ReadInput, revision: number): Promise<void> {
        if (!this.#isCurrentRead(attempt, revision)) {
            return;
        }
        // Only a streamed view can replace the state while this read is in flight.
        const previousView = this.state.view;
        try {
            const view = await this.api.read(attempt);
            if (this.#isCurrentRead(attempt, revision)) {
                this.updateReadRecovery(this.api.shouldRetryPartialRead?.(view));
                this.readFailure = undefined;
                this.publish({
                    ...this.state,
                    view: this.resolveReadView(view, attempt),
                    error: this.pending === null && this.errorFromRead ? null : this.state.error
                });
            }
        }
        catch (error) {
            if (this.#isCurrentRead(attempt, revision)) {
                const failure = toError(error);
                this.invalidateLostAuthority(failure);
                const shouldRetryRead = this.api.shouldRetryRead ?? isRetryableApiViewFailure;
                const retryable = shouldRetryRead(failure);
                const superseded = previousView !== this.state.view && retryable;
                this.errorFromRead = true;
                this.readFailure = failure;
                this.publish({
                    ...this.state,
                    view: superseded ? this.state.view : null,
                    error: toRequestFailureMessage(failure, attempt.session)
                });
                this.updateReadRecovery(retryable);
            }
        }
    }

    private async send(pending: AuthenticatedResource.Pending<Request>): Promise<void> {
        const attempt = this.attempt();
        if (attempt === null || !this.api.change) {
            return;
        }
        this.pending = pending;
        const readsResult = this.config.changeResult === 'read';
        if (readsResult) {
            this.revision++;
        }
        this.publish({ ...this.state, busy: true, retryPending: false, error: null });
        if (!this.current(attempt)) {
            return;
        }
        try {
            const refusal = await this.api.change({ ...attempt, ...pending });
            if (!this.current(attempt)) {
                return;
            }
            this.pending = null;
            if (readsResult) {
                this.revision++;
                await this.readLatest();
            }
            if (this.current(attempt) && refusal !== null) {
                this.setError(refusal);
            }
        }
        catch (caught) {
            if (this.current(attempt)) {
                const error = toError(caught);
                this.invalidateLostAuthority(error);
                if (isDefinitiveApiMutationFailure(error)) {
                    this.pending = null;
                }
                this.setError(
                    error instanceof ApiHttpError && error.mutationFailure?.retry?.kind === 'exhausted'
                        ? 'The request could not complete. Refresh and try the action again.'
                        : toRequestFailureMessage(error, attempt.session)
                );
            }
        }
        finally {
            this.finishOperation(attempt);
        }
    }

    private invalidateLostAuthority(error: Error): void {
        if (error instanceof ApiHttpError && (error.status === 401 || error.status === 403)) {
            this.invalidate();
        }
    }

    /**
     * A stopped resource hears no auth change. The guest session it knew is gone, so the seat is; a registered session
     * may have ended by a logout, which is not told.
     */
    private observeStartSession(): void {
        const previous = this.session;
        this.session = this.dependencies.auth.session();
        if (this.session !== undefined) {
            this.sessionEndNotice = null;
        }
        else if (previous?.guestRoom !== undefined) {
            this.sessionEndNotice = toSessionEndMessage(previous);
        }
    }

    private authenticationChanged(state: RallarAuthState): void {
        const previous = this.session;
        const next = this.dependencies.auth.session();
        if (toSessionKey(next) === toSessionKey(previous)) {
            return;
        }
        this.session = next;
        this.sessionEndNotice = toSessionEndNotice(previous, state);
        this.invalidate();
        if (this.dependencies.activity.isActive()) {
            void this.readLatest();
        }
    }

    /** Keep one backoff across complete and partial failures until the whole read succeeds. */
    private updateReadRecovery(retryable?: boolean): void {
        this.cancelReadRetry?.();
        this.cancelReadRetry = null;
        if (!retryable) {
            this.readRetries.recordSuccess();
            return;
        }
        const { timers, activity } = this.dependencies;
        const nowMs = timers.nowMs();
        this.cancelReadRetry = timers.schedule(() => {
            this.cancelReadRetry = null;
            if (activity.isActive()) {
                void this.readLatest();
            }
        }, this.readRetries.recordFailure(nowMs) - nowMs);
    }

    private invalidate(): void {
        this.updateReadRecovery(false);
        this.revision++;
        this.abortRequests();
        const reads = this.reads;
        this.reads = null;
        void reads?.stop();
        this.pending = null;
        this.readFailure = undefined;
        this.publishEmpty();
    }

    /** What they still answer is not taken, and they say nothing about having been given up. */
    private abortRequests(): void {
        this.controller.abort();
        this.controller = new AbortController();
    }

    /** The session's end stands as a read's error, which a requested refresh does not dismiss. */
    private publishEmpty(): void {
        const error = this.subscriptions === null ? null : this.sessionEndNotice;
        this.errorFromRead ||= error !== null;
        this.publish({ view: null, busy: false, retryPending: false, error });
    }

    private authKey(): string | null {
        return toSessionKey(this.dependencies.auth.session());
    }

    protected attempt(): AuthenticatedResource.ReadInput | null {
        const session = this.dependencies.auth.session();
        return this.subscriptions === null || session === undefined
            ? null
            : { scope: this.config.scope, session, signal: this.controller.signal };
    }

    private publish(state: AuthenticatedResource.State<View>): void {
        this.state = state;
        this.notifications.publishLatest(state);
    }
}

function toSessionKey(session: AuthSession | undefined): string | null {
    return session === undefined ? null : toAuthSessionKey(session);
}
