import { isRoutineFormationObservation } from '@shared-test/rallar-bb-test/browser/diagnostic-recording/routine-formation-diagnostics.ts';
import type {
    RallarRtcFacade,
    RallarRtcRoomTransportStatus
} from '@shared-web/browser/rallar-rtc-facade.ts';
import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import type {
    RallarRoomFormation,
    RallarRoomFormationStatus
} from '@shared-web/browser/rooms/formation/rallar-room-formation-contracts.ts';
import { isSameGroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import type {
    BlackBoxRallarEvent,
    BlackBoxRallarFormationCommandDiagnostics,
    BlackBoxRallarFormationCommandRequest,
    BlackBoxRallarFormationReadinessDiagnostics,
    BlackBoxRallarFormationRoomInput,
    BlackBoxRallarFormationRoomStatus,
    BlackBoxRallarFormationRuntime,
    BlackBoxRallarFormationSummary
} from '../black-box-rallar-operation-contracts.ts';
import { FormationAcceptedHold } from './formation-accepted-hold.ts';
import { FORMATION_LAYOUT_QUIET_WINDOW_MS, FormationHeldReshapeReading } from './formation-held-reshape-reading.ts';
import { FormationLayoutTiming } from './formation-layout-timing.ts';
import { toFormationReadinessRejection } from './formation-readiness-rejection.ts';

export const BLACK_BOX_RALLAR_FORMATION_TOPICS = {
    changed: 'rallar.browser.formation.changed',
    layout: 'rallar.browser.formation.layout',
    layoutTiming: 'rallar.browser.formation.layout-timing',
    roomStatus: 'rallar.browser.formation.room-status',
    ready: 'rallar.browser.formation.ready'
} as const;

export interface BlackBoxRallarFormationControllerDependencies {
    formation(roomRef: GroupRef): RallarRoomFormation;
    readonly rtc: Pick<RallarRtcFacade, 'roomStatus' | 'waitForRoom' | 'onStatus'>;
    emit(event: Omit<BlackBoxRallarEvent, 'atEpochMs'>): void;
    now(): number;
}

/**
 * The browser-side formation surface the black-box agents drive: it issues one of the eight
 * lifecycle commands through the shipped room handle, awaits the browser's own room readiness
 * without opening a lane, reads the formation view only once the page's layout has settled, and
 * forwards what it observes as diagnostics.
 */
export class BlackBoxRallarFormationController implements BlackBoxRallarFormationRuntime {
    readonly #dependencies: BlackBoxRallarFormationControllerDependencies;
    readonly #acceptedHold = new FormationAcceptedHold();
    readonly #heldReshape: FormationHeldReshapeReading;

    constructor(dependencies: BlackBoxRallarFormationControllerDependencies) {
        this.#dependencies = dependencies;
        this.#heldReshape = new FormationHeldReshapeReading({
            readView: (roomRef, timeoutMs) => dependencies.formation(roomRef).readView({ timeoutMs }),
            now: () => dependencies.now()
        });
    }

    command = async (
        request: BlackBoxRallarFormationCommandRequest
    ): Promise<BlackBoxRallarFormationCommandDiagnostics> => {
        const handle = this.#dependencies.formation(request.roomRef);
        const receipt = await this.#issue(handle, request);
        return { receipt, formation: this.#requireSummary(request.roomRef) };
    };

    /** Observes the product room-readiness owner without opening a lane itself. */
    readiness = async (
        room: BlackBoxRallarFormationRoomInput
    ): Promise<BlackBoxRallarFormationReadinessDiagnostics> => {
        const status = await this.#dependencies.rtc.waitForRoom(room.roomRef, {
            connect: false,
            timeoutMs: room.timeoutMs
        });
        const formationStatus = this.#dependencies.formation(room.roomRef).status();
        const summary = formationStatus === undefined
            ? undefined
            : toFormationSummary(room.roomRef, formationStatus, status.rtc);
        if (
            formationStatus === undefined ||
            summary === undefined ||
            summary.room.state !== 'open' ||
            summary.room.desiredPeerIds.length === 0
        ) {
            throw this.#emitNotReady(room, status.rtc, summary !== undefined);
        }
        const diagnostics = await this.#observeReadiness(room, formationStatus, summary);
        this.#emit(BLACK_BOX_RALLAR_FORMATION_TOPICS.ready, room.roomRef, diagnostics);
        return diagnostics;
    };

    /** The clock and the accepted hold are taken before the view read, so a slow read cannot lengthen the hold. */
    #observeReadiness = async (
        room: BlackBoxRallarFormationRoomInput,
        formationStatus: RallarRoomFormationStatus,
        summary: BlackBoxRallarFormationSummary
    ): Promise<BlackBoxRallarFormationReadinessDiagnostics> => {
        const readyAtEpochMs = this.#dependencies.now();
        const acceptedHeldSinceEpochMs = this.#acceptedHold.observe(formationStatus, readyAtEpochMs);
        const acceptedHeld = acceptedHeldSinceEpochMs === undefined ? undefined : {
            acceptedHeldSinceEpochMs,
            acceptedHeldForMs: Math.max(0, readyAtEpochMs - acceptedHeldSinceEpochMs)
        };
        const hasPendingLayout = isPendingLayout(summary);
        const settled = !hasPendingLayout &&
            acceptedHeld !== undefined &&
            acceptedHeld.acceptedHeldForMs >= FORMATION_LAYOUT_QUIET_WINDOW_MS;
        const heldReshape = await this.#heldReshape.observe(
            settled
                ? {
                    roomRef: room.roomRef,
                    settled,
                    acceptedHeldSinceEpochMs: acceptedHeld.acceptedHeldSinceEpochMs,
                    timeoutMs: room.timeoutMs
                }
                : { roomRef: room.roomRef, settled }
        );
        return { readyAtEpochMs, formation: summary, hasPendingLayout, ...acceptedHeld, heldReshape };
    };

    #emitNotReady = (
        room: BlackBoxRallarFormationRoomInput,
        rtc: RallarRtcRoomTransportStatus,
        roomHeld: boolean
    ): Error => {
        const observation = toFormationReadinessRejection(rtc, roomHeld);
        const error = this.#notReady(room);
        try {
            this.#emit('rallar.browser.formation.not-ready', room.roomRef, observation);
        }
        catch {
            // The captured observation must not replace the original readiness failure.
        }
        return error;
    };

    summary = (roomRef: GroupRef): BlackBoxRallarFormationSummary | undefined => {
        const status = this.#dependencies.formation(roomRef).status();
        return status === undefined
            ? undefined
            : toFormationSummary(roomRef, status, this.#dependencies.rtc.roomStatus(roomRef).rtc);
    };

    installDiagnostics = (roomRef: GroupRef): RallarUnsubscribe => {
        const handle = this.#dependencies.formation(roomRef);
        const layoutTiming = new FormationLayoutTiming((timing) =>
            this.#emit(BLACK_BOX_RALLAR_FORMATION_TOPICS.layoutTiming, roomRef, timing)
        );
        const subscriptions = [
            handle.onChange((status) => {
                this.#acceptedHold.observe(status, this.#dependencies.now());
                this.#emit(
                    BLACK_BOX_RALLAR_FORMATION_TOPICS.changed,
                    roomRef,
                    toFormationSummary(roomRef, status, this.#dependencies.rtc.roomStatus(roomRef).rtc)
                );
            }),
            handle.onLayout((event) => {
                this.#emit(BLACK_BOX_RALLAR_FORMATION_TOPICS.layout, roomRef, {
                    kind: event.kind,
                    ...(event.kind === 'layoutRemoved'
                        ? { role: event.role, identity: event.previous.identity }
                        : { role: event.layout.role, identity: event.layout.identity })
                });
                layoutTiming.observe(event, this.#dependencies.now());
                const status = handle.status();
                if (status !== undefined) {
                    this.#acceptedHold.observe(status, this.#dependencies.now());
                }
                // Lanes dialed while the layout was planned are already open, so no RTC change follows. Alone in a
                // layout a member reads `open` with no peers, which would satisfy a wait for its route.
                if (
                    event.kind === 'layoutAccepted' &&
                    this.#dependencies.rtc.roomStatus(roomRef).rtc.desiredPeerIds.length > 0
                ) {
                    this.#emitRoomStatus(roomRef);
                }
            }),
            this.#dependencies.rtc.onStatus(() => this.#emitRoomStatus(roomRef))
        ];
        return () => {
            for (const unsubscribe of subscriptions) {
                unsubscribe();
            }
        };
    };

    #emitRoomStatus(roomRef: GroupRef): void {
        const status = this.#dependencies.formation(roomRef).status();
        if (status === undefined) {
            return;
        }
        const transport = this.#dependencies.rtc.roomStatus(roomRef);
        const data = {
            room: toFormationRoomStatus(transport.rtc),
            groupRevision: status.snapshot.causalRevision.groupRevision
        };
        const topic = BLACK_BOX_RALLAR_FORMATION_TOPICS.roomStatus;
        const routine = isRoutineFormationObservation(roomRef, status, transport);
        this.#dependencies.emit({
            kind: 'diagnostic',
            topic,
            roomId: roomRef.groupId,
            applicationId: roomRef.applicationId,
            workspaceId: roomRef.workspaceId,
            data,
            ...(routine ? { routineBrowserDiagnostic: true as const } : {})
        });
    }

    #issue = (
        handle: RallarRoomFormation,
        request: BlackBoxRallarFormationCommandRequest
    ): Promise<GroupSnapshot> => {
        const { input } = request;
        const options = request.reason === undefined ? {} : { reason: request.reason };
        switch (input.command) {
            case 'connect':
                return handle.connect(
                    input.layout === undefined
                        ? options
                        : { ...options, layout: input.layout }
                );
            case 'reconfigure':
                return handle.reconfigure(
                    input.landing === undefined
                        ? options
                        : { ...options, landing: input.landing }
                );
            case 'plan':
                return handle.plan(options);
            case 'activate':
                return handle.activate(options);
            case 'pause':
                return handle.pause(options);
            case 'resume':
                return handle.resume(options);
            case 'reset':
                return handle.reset(options);
            case 'start':
                return handle.start(options);
        }
    };

    #notReady = (room: BlackBoxRallarFormationRoomInput): Error => {
        const summary = this.summary(room.roomRef);
        const observed = summary === undefined ? 'no room held' : 'state ' + summary.room.state;
        return new Error(
            'RALLAR_BLACK_BOX_FORMATION_NOT_READY: the room did not open within ' +
                room.timeoutMs +
                ' ms (' +
                observed +
                ').'
        );
    };

    #requireSummary = (roomRef: GroupRef): BlackBoxRallarFormationSummary => {
        const summary = this.summary(roomRef);
        if (summary === undefined) {
            throw new Error(
                'RALLAR_BLACK_BOX_FORMATION_ROOM_NOT_HELD: ' + roomRef.groupId
            );
        }
        return summary;
    };

    #emit = (topic: string, roomRef: GroupRef, data: object): void => {
        this.#dependencies.emit({
            kind: 'diagnostic',
            topic,
            roomId: roomRef.groupId,
            applicationId: roomRef.applicationId,
            workspaceId: roomRef.workspaceId,
            data
        });
    };
}

/** A planned slot with the exact accepted identity is already settled, not a pending replacement. */
function isPendingLayout(summary: BlackBoxRallarFormationSummary): boolean {
    return summary.planned !== undefined &&
        (summary.accepted === undefined ||
            !isSameGroupLayoutIdentity(summary.planned.identity, summary.accepted.identity));
}

/**
 * Built field by field rather than spread: the status declares its absent-capable fields as
 * required-with-`undefined`, and a spread would carry explicit `undefined` keys into the block
 * that a recipe's `exists` operator then reads as present.
 */
function toFormationSummary(
    roomRef: GroupRef,
    status: RallarRoomFormationStatus,
    room: RallarRtcRoomTransportStatus
): BlackBoxRallarFormationSummary {
    return {
        roomRef,
        stage: status.stage,
        formationEpoch: status.formationEpoch,
        formationAttemptCount: status.formationAttemptCount,
        ...(status.lastFormationOutcome !== undefined
            ? { lastFormationOutcome: status.lastFormationOutcome }
            : {}),
        causalRevision: status.snapshot.causalRevision,
        activeSessionCount: status.snapshot.activeSessions.length,
        transportState: status.transportState,
        dialing: status.dialing,
        memberPolicy: status.memberPolicy,
        ...(status.accepted !== undefined ? { accepted: status.accepted } : {}),
        ...(status.planned !== undefined ? { planned: status.planned } : {}),
        ...(status.condition !== undefined
            ? { condition: status.condition }
            : {}),
        ...(status.coverageRate !== undefined
            ? { coverageRate: status.coverageRate }
            : {}),
        room: toFormationRoomStatus(room)
    };
}

/** The room block a pin may assert on; the peers array, lane id and read-time clock are dropped. */
function toFormationRoomStatus(
    room: RallarRtcRoomTransportStatus
): BlackBoxRallarFormationRoomStatus {
    return {
        state: room.state,
        ...(room.acceptedLayoutIdentity !== undefined
            ? { acceptedLayoutIdentity: room.acceptedLayoutIdentity }
            : {}),
        desiredPeerIds: room.desiredPeerIds,
        readyPeerIds: room.readyPeerIds,
        activePeerIds: room.activePeerIds,
        failedPeerIds: room.failedPeerIds
    };
}
