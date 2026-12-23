import {
    useCallback,
    useEffect,
    useState,
    type Dispatch,
    type RefObject,
    type SetStateAction
} from 'react';

import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import {
    rallar,
    type RallarDirectorStatus,
    type RallarUnsubscribe
} from '@shared-web/browser/rallar.ts';
import type { RallarGameHostAppointResult } from '@shared-web/game/director/rallar-game-director-appointment-contracts.ts';
import type { RallarGameDiagnostics } from '@shared-web/game/mod.ts';
import type { ALDeliveryLifecycle } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { readRoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import { FailureBackoff } from '@shared/resilience/failure-backoff.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';

import type { ArenaRallarGameMatchHandle } from '../../rallar-game-match-adapter.ts';
import type { DirectorAttemptSource, DirectorAttemptState } from '../arena-connection-contracts.ts';
import { isCurrentArenaSpectator } from '../arena-participation.ts';
import { ArenaDirectorAwayWatch } from './arena-director-away-watch.ts';
import type { ArenaDirectorOfferAnswers } from './arena-director-offer-answers.ts';
import type { ArenaDirectorStateRecovery } from './arena-director-state-recovery.ts';
import { ArenaDirectorSuccessionSeat, type ArenaAppointResult } from './arena-director-succession-seat.ts';
import { handOverArenaDirector, type ArenaDirectorRelease } from './hand-over-arena-director.ts';
import { toCapabilityDelivery, toDirectorAttemptState } from './to-director-attempt-state.ts';

interface ArenaDirectorAppointmentInput {
    readonly arenaMatchRef: RefObject<ArenaRallarGameMatchHandle | undefined>;
    readonly arenaSnapshotRef: Readonly<RefObject<ArenaSnapshot | undefined>>;
    readonly offerAnswers: ArenaDirectorOfferAnswers;
    readonly stateRecovery: Pick<ArenaDirectorStateRecovery, 'waitForRelease'>;
    readonly isCurrentNetworkGeneration: (generation: number) => boolean;
    readonly currentNetworkSignal: () => AbortSignal;
    /** Waits and ages on elapsed time, which a change of the device's clock does not move. */
    readonly timers: Timers;
    /** Dates an attempt for the diagnostics. */
    readonly nowDeviceEpochMs: () => number;
    readonly networkGenerationRef: RefObject<number>;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly setDirectorAttempt: Dispatch<SetStateAction<DirectorAttemptState>>;
    readonly setDirectorStatus: Dispatch<SetStateAction<RallarDirectorStatus>>;
    readonly setGameDiagnostics: Dispatch<SetStateAction<RallarGameDiagnostics | undefined>>;
}

interface ArenaDirectorAppointmentActions {
    attemptDirectorAppointment(source: DirectorAttemptSource): Promise<void>;
    /** Whether the room has no director in its presence, or one silent past its grace (`ArenaDirectorAwayWatch`). */
    isDirectorAway(roomId: string): boolean;
    /** The director's hand-over before its page reloads; the signal's abort ends it with the abort's reason. */
    handOverDirector(signal: AbortSignal): Promise<ArenaDirectorRelease>;
}

interface DirectorAppointmentAttempt {
    readonly source: DirectorAttemptSource;
    readonly generation: number;
    readonly roomId: string | undefined;
    readonly match: ArenaRallarGameMatchHandle | undefined;
    readonly startedAtEpochMs: number;
    readonly signal: AbortSignal;
}

/** The page's automatic attempts after one that did not appoint wait one second, doubling up to eight. */
const AUTOMATIC_RETRY = { baseMs: 1_000, maxMs: 8_000 } as const;

export function useArenaDirectorAppointment(input: ArenaDirectorAppointmentInput): ArenaDirectorAppointmentActions {
    const [appointment] = useState(() => new ArenaDirectorAppointment(input));
    useEffect(() => () => appointment.stop(), [appointment]);
    const attemptDirectorAppointment = useCallback(
        (source: DirectorAttemptSource) => appointment.appoint(source),
        [appointment]
    );
    const isDirectorAway = useCallback((roomId: string) => appointment.isDirectorAway(roomId), [appointment]);
    const handOverDirector = useCallback((signal: AbortSignal) => appointment.handOver(signal), [appointment]);
    return { attemptDirectorAppointment, isDirectorAway, handOverDirector };
}

class ArenaDirectorAppointment {
    private readonly input: ArenaDirectorAppointmentInput;
    private readonly automaticRetry = new FailureBackoff(AUTOMATIC_RETRY);
    private automaticRetryGeneration: number | undefined = undefined;
    private current: DirectorAppointmentAttempt | undefined;
    private unsubscribeDelivery: RallarUnsubscribe | undefined;
    /** The last capability report and the match it went to; a new match runtime reports again. */
    private capabilityReport: { readonly match: ArenaRallarGameMatchHandle; readonly atMs: number; } | undefined;
    private readonly succession: ArenaDirectorSuccessionSeat;
    private readonly away: ArenaDirectorAwayWatch;
    private readonly stopOnAbort = () => this.stop();

    constructor(input: ArenaDirectorAppointmentInput) {
        this.input = input;
        this.succession = new ArenaDirectorSuccessionSeat(input);
        this.away = new ArenaDirectorAwayWatch(input.timers);
    }

    async appoint(source: DirectorAttemptSource): Promise<void> {
        if (rallar.session()?.guestRoom || isCurrentArenaSpectator()) {
            return;
        }
        if (source === 'auto' && !this.mayAttemptAutomatically()) {
            return;
        }
        const attempt = this.start(source);
        if (!attempt.roomId || !attempt.match) {
            this.finish(attempt, {
                status: 'failed',
                reason: !attempt.roomId
                    ? 'Cannot appoint a director without an arena room.'
                    : 'Rallar Game match is not ready yet.'
            });
            return;
        }
        try {
            await this.reportCapabilityIfStale(attempt, attempt.match);
            if (!this.isCurrent(attempt)) {
                return;
            }
            const result = source === 'auto' && !this.needsDirector(attempt.roomId)
                ? { status: 'not-elected' as const, reason: 'The room\'s director is in its presence again.' }
                : await this.appointInRoom(attempt, attempt.match);
            if (!this.isCurrent(attempt)) {
                return;
            }
            const directorStatus = result.directorStatus ?? rallar.director.status(attempt.roomId);
            const diagnostics = attempt.match.diagnostics();
            this.input.setDirectorStatus((previous) => this.isCurrent(attempt) ? directorStatus : previous);
            this.input.setGameDiagnostics((previous) => this.isCurrent(attempt) ? diagnostics : previous);
            this.finish(attempt, result);
        }
        catch (error) {
            if (!this.isCurrent(attempt)) {
                return;
            }
            this.recordAutomaticResult(attempt, 'failed');
            this.finish(attempt, { status: 'failed', reason: error instanceof Error ? error.message : String(error) });
        }
    }

    isDirectorAway(roomId: string): boolean {
        return this.away.isAway(roomId);
    }

    /** The director's hand-over before its page reloads; a page without its room's match keeps the room. */
    async handOver(signal: AbortSignal): Promise<ArenaDirectorRelease> {
        const match = this.input.arenaMatchRef.current;
        const roomRef = rallar.rooms.state().currentRoomRef;
        const session = rallar.session();
        if (!match || !session || !roomRef || roomRef.groupId !== this.input.roomIdRef.current) {
            return 'kept';
        }
        return await handOverArenaDirector({
            match,
            roomRef,
            readSnapshot: () => this.input.arenaSnapshotRef.current,
            answers: this.input.offerAnswers,
            stateRecovery: this.input.stateRecovery,
            succession: this.succession.read(roomRef, session),
            timers: this.input.timers,
            signal: AbortSignal.any([this.input.currentNetworkSignal(), signal])
        });
    }

    stop(): void {
        this.current?.signal.removeEventListener('abort', this.stopOnAbort);
        this.current = undefined;
        this.unsubscribeDelivery?.();
        this.unsubscribeDelivery = undefined;
    }

    /**
     * An automatic attempt runs only for a casual room's match runtime, which a tournament room has none of, while
     * the room needs a director, and not before its retry is due after one that did not appoint.
     */
    private mayAttemptAutomatically(): boolean {
        const roomId = this.input.roomIdRef.current;
        const generation = this.input.networkGenerationRef.current;
        if (this.automaticRetryGeneration !== generation) {
            this.automaticRetryGeneration = generation;
            this.automaticRetry.recordSuccess();
        }
        if (!roomId || !this.input.arenaMatchRef.current) {
            return false;
        }
        if (!this.needsDirector(roomId)) {
            this.automaticRetry.recordSuccess();
            return false;
        }
        return this.automaticRetry.getRetryAtMs(this.input.timers.nowMs()) === undefined;
    }

    /** The page's own appointment renews its seat; any other page attempts only while the room has no director. */
    private needsDirector(roomId: string): boolean {
        return rallar.director.status(roomId).isDirector || this.away.isAway(roomId);
    }

    /**
     * The election counts a report for its TTL, so an automatic attempt reports again only once half of it has
     * passed; the player's own attempt always reports.
     */
    private async reportCapabilityIfStale(
        attempt: DirectorAppointmentAttempt,
        match: ArenaRallarGameMatchHandle
    ): Promise<void> {
        const nowMs = this.input.timers.nowMs();
        const last = this.capabilityReport;
        if (
            attempt.source === 'auto' && last?.match === match &&
            nowMs - last.atMs < match.election().capabilityTtlMs / 2
        ) {
            return;
        }
        const report = await match.reportCapability();
        if (!this.isCurrent(attempt)) {
            return;
        }
        if (report.status === 'sent') {
            this.capabilityReport = { match, atMs: nowMs };
        }
        this.observeDelivery(attempt, report.ws);
    }

    /**
     * The room's own record picks the rule: a room on director succession, which refuses any other appointment, is
     * claimed by its succession rule (D1116 Q10), and an owner's or admin's own appointment there appoints it; any
     * other room by the elected appointment.
     */
    private async appointInRoom(
        attempt: DirectorAppointmentAttempt,
        match: ArenaRallarGameMatchHandle
    ): Promise<ArenaAppointResult> {
        const { currentRoom, currentRoomRef } = rallar.rooms.state();
        const session = rallar.session();
        if (
            !session || !currentRoom || !currentRoomRef || currentRoomRef.groupId !== attempt.roomId ||
            readRoomDirectorSuccession(currentRoom.group.metadata) === null
        ) {
            const result = await match.appointIfElected();
            this.recordAutomaticResult(attempt, result.status);
            return result;
        }
        const result = await this.succession.attempt({
            source: attempt.source,
            room: currentRoom,
            roomRef: currentRoomRef,
            session,
            signal: attempt.signal
        });
        this.recordAutomaticResult(attempt, result.status);
        return result;
    }

    private recordAutomaticResult(attempt: DirectorAppointmentAttempt, status: ArenaAppointResult['status']): void {
        if (attempt.source !== 'auto') {
            return;
        }
        if (status === 'appointed') {
            this.automaticRetry.recordSuccess();
            return;
        }
        this.automaticRetry.recordFailure(this.input.timers.nowMs());
    }

    private start(source: DirectorAttemptSource): DirectorAppointmentAttempt {
        this.stop();
        const attempt: DirectorAppointmentAttempt = {
            source,
            generation: this.input.networkGenerationRef.current,
            roomId: this.input.roomIdRef.current,
            match: this.input.arenaMatchRef.current,
            startedAtEpochMs: this.input.nowDeviceEpochMs(),
            signal: this.input.currentNetworkSignal()
        };
        this.current = attempt;
        attempt.signal.addEventListener('abort', this.stopOnAbort, { once: true });
        this.input.setDirectorAttempt((previous) =>
            this.isCurrent(attempt)
                ? {
                    source,
                    status: 'pending',
                    startedAtEpochMs: attempt.startedAtEpochMs,
                    capabilityDelivery: undefined
                }
                : previous
        );
        return attempt;
    }

    private isCurrent(attempt: DirectorAppointmentAttempt): boolean {
        return this.current === attempt && !attempt.signal.aborted &&
            this.input.isCurrentNetworkGeneration(attempt.generation) &&
            this.input.arenaMatchRef.current === attempt.match && this.input.roomIdRef.current === attempt.roomId;
    }

    private observeDelivery(attempt: DirectorAppointmentAttempt, handle: RallarMessageHandle | undefined): void {
        if (!handle) {
            return;
        }
        this.updateDelivery(attempt, handle.lifecycle());
        this.unsubscribeDelivery = handle.onEvent((lifecycle) => this.updateDelivery(attempt, lifecycle));
    }

    private updateDelivery(attempt: DirectorAppointmentAttempt, lifecycle: ALDeliveryLifecycle): void {
        if (!this.isCurrent(attempt)) {
            return;
        }
        const capabilityDelivery = toCapabilityDelivery(lifecycle);
        this.input.setDirectorAttempt((previous) =>
            this.isCurrent(attempt) && previous.status !== 'idle' ? { ...previous, capabilityDelivery } : previous
        );
    }

    private finish(
        attempt: DirectorAppointmentAttempt,
        result: Pick<RallarGameHostAppointResult, 'status' | 'reason'>
    ): void {
        if (!this.isCurrent(attempt)) {
            return;
        }
        const finishedAtEpochMs = this.input.nowDeviceEpochMs();
        this.input.setDirectorAttempt((previous) =>
            this.isCurrent(attempt)
                ? toDirectorAttemptState({
                    source: attempt.source,
                    startedAtEpochMs: attempt.startedAtEpochMs,
                    finishedAtEpochMs,
                    resultStatus: result.status,
                    reason: result.reason,
                    capabilityDelivery: previous.capabilityDelivery
                })
                : previous
        );
    }
}
