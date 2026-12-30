import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeNearbyLabel, type NearbyRoomRequest, type NearbyRoomResult } from '@shared/api/nearby/nearby-room.ts';
import { Command } from '@shared/cache/Command.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import { createDefaultElapsedTimers, type Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    isDefinitiveApiMutationFailure,
    shouldRetryApiMutation
} from '../../api/is-definitive-api-mutation-failure.ts';
import { toAuthSessionKey } from '../../auth/to-auth-session-key.ts';
import { BrowserActivity } from '../../browser-activity.ts';
import type { RallarAuthFacade } from '../../session/rallar-auth-facade.ts';
import { changeNearbyRoom } from './nearby-room-api.ts';

export namespace NearbyAdvertisement {
    export type State =
        | NearbyRoomResult
        | { readonly status: 'paused'; }
        | { readonly status: 'uncertain'; readonly error: Error | undefined; }
        | { readonly status: 'error'; readonly error: Error; };

    export interface Input {
        readonly roomRef: GroupRef;
        readonly label: string;
        readonly session: AuthSession;
        readonly auth: Pick<RallarAuthFacade, 'onChange'>;
        readonly onChange: (state: State) => void;
    }

    export interface Dependencies {
        readonly activity: BrowserActivity;
        readonly timers: Timers;
        readonly change: typeof changeNearbyRoom;
        readonly requestId: () => string;
    }
}

export class NearbyAdvertisement {
    private readonly input: NearbyAdvertisement.Input;
    private readonly dependencies: NearbyAdvertisement.Dependencies;
    private readonly subscriptions = new SubscriptionScope();
    private readonly writes = new KeyedSerialRuns<'lease'>();
    private readonly completion = Promise.withResolvers<NearbyAdvertisement.State>();
    private generation = 0;
    private stopRepeating: (() => void) | undefined;
    private stopped = false;
    private finished = false;
    private handle: string | undefined;
    private publishing = false;

    private constructor(input: NearbyAdvertisement.Input, dependencies: NearbyAdvertisement.Dependencies) {
        this.input = input;
        this.dependencies = dependencies;
    }

    /** Call only on explicit opt-in. Keep the original credential for withdrawal even if the tab changes identity. */
    static start(input: NearbyAdvertisement.Input, dependencies: NearbyAdvertisement.Dependencies = {
        activity: new BrowserActivity(),
        timers: createDefaultElapsedTimers(),
        change: changeNearbyRoom,
        requestId: () => crypto.randomUUID()
    }): () => Promise<NearbyAdvertisement.State> {
        const owner = new NearbyAdvertisement({
            ...input,
            label: decodeNearbyLabel(input.label),
            roomRef: { ...input.roomRef },
            session: { ...input.session }
        }, dependencies);
        owner.subscriptions.add(input.auth.onChange((state) => {
            if (!state.session || toAuthSessionKey(state.session) !== toAuthSessionKey(owner.input.session)) {
                void owner.stop();
            }
        }));
        owner.subscriptions.add(dependencies.activity.onChange(() => owner.activityChanged()));
        owner.activityChanged();
        return () => owner.stop();
    }

    private activityChanged(): void {
        if (this.stopped) {
            return;
        }
        const { activity, timers } = this.dependencies;
        if (!activity.isActive()) {
            this.pause();
        }
        else if (!this.stopRepeating) {
            const generation = ++this.generation;
            this.stopRepeating = startRepeating({
                timers,
                intervalMs: 20_000,
                firstRun: 'now',
                run: () => this.writes.run('lease', () => this.publish(generation))
            });
        }
    }

    private stop(): Promise<NearbyAdvertisement.State> {
        if (!this.stopped) {
            this.stopped = true;
            this.subscriptions.unsubscribe();
            this.pause();
        }
        return this.completion.promise;
    }

    private pause(): void {
        ++this.generation;
        this.stopRepeating?.();
        this.stopRepeating = undefined;
        // Let the bounded write return its handle. Aborting locally cannot undo a server commit.
        void this.writes.run('lease', () => this.withdraw());
        if (this.publishing || this.handle) {
            this.input.onChange({ status: 'uncertain', error: undefined });
        }
    }

    private async publish(generation: number): Promise<void> {
        if (generation !== this.generation || this.stopped) {
            return;
        }
        const request: NearbyRoomRequest = this.handle
            ? { action: 'renew', handle: this.handle }
            : { action: 'advertise', label: this.input.label };
        this.publishing = true;
        const state = await this.change(request);
        this.publishing = false;
        if (state.status === 'active') {
            this.handle = state.handle;
            if (generation === this.generation) {
                this.input.onChange(state);
            }
            return;
        }
        if (this.handle) {
            await this.withdraw(state);
        }
        else {
            this.finish(state);
        }
    }

    private async withdraw(failure?: NearbyAdvertisement.State): Promise<void> {
        if (this.finished) {
            return;
        }
        if (this.handle) {
            const result = await this.change({ action: 'stop', handle: this.handle });
            if (result.status !== 'stopped') {
                const error = 'error' in result ? result.error : new Error('Withdrawal was not confirmed');
                this.finish({ status: 'uncertain', error });
                return;
            }
            this.handle = undefined;
        }
        if (failure || this.stopped) {
            this.finish(failure ?? { status: 'stopped' });
        }
        else if (!this.stopRepeating) {
            this.input.onChange({ status: 'paused' });
        }
    }

    private async change(request: NearbyRoomRequest): Promise<NearbyAdvertisement.State> {
        const { roomRef, session } = this.input;
        const { requestId, change } = this.dependencies;
        const generation = this.generation;
        let firstFailure: Error | undefined;
        try {
            const id = requestId();
            const result = await new Command((signal) =>
                change({
                    roomRef,
                    session,
                    request,
                    requestId: id,
                    signal: signal!
                }), {
                timeoutMs: 8_000,
                maxAttempts: 2,
                shouldRetry: (error, attempt) =>
                    (request.action === 'stop' || generation === this.generation) &&
                    shouldRetryApiMutation(error, attempt),
                hooks: {
                    onAttemptError: (cause) => {
                        firstFailure ??= toError(cause);
                    }
                }
            }).run();
            // Ingress can deny a retry or return unavailable before looking up the original receipt.
            return firstFailure && result.status === 'unavailable'
                ? { status: 'uncertain', error: firstFailure }
                : result;
        }
        catch (cause) {
            const error = firstFailure ?? toError(cause);
            return { status: isDefinitiveApiMutationFailure(error) ? 'error' : 'uncertain', error };
        }
    }

    private finish(state: NearbyAdvertisement.State): void {
        this.finished = true;
        this.stopped = true;
        this.subscriptions.unsubscribe();
        this.stopRepeating?.();
        this.completion.resolve(state);
        this.input.onChange(state);
    }
}
