import type {
    RallarDirectorRelayHandle,
    RallarDirectorStatus
} from '@shared-web/browser/director/rallar-director-facade.ts';
import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import {
    readRallarGroupDirectorAppointment,
    type RallarGroupDirectorAppointmentEligibility
} from '@shared/api/group-director.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    resolveRoomDirectorSuccessionCommand,
    type ResolveRoomDirectorSuccessionCommandInput
} from '@shared/api/room-directors/resolve-room-director-succession-command.ts';
import {
    readRoomDirectorSuccession,
    type RoomDirectorSuccession
} from '@shared/api/room-directors/room-director-succession-record.ts';
import { roomGuestAccessMode } from '@shared/api/room-guests/access.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import { TOWN_ROOM_REFRESH_TIMEOUT_MS } from './agreement/town-match-recovery-window.ts';
import { toTownHostWaitReason, townHostPolicy } from './town-host-policy.ts';
import type { TownMatchIdentity } from './town-match.ts';

export namespace TownMatchRoom {
    export interface Dependencies {
        readonly browser: Browser;
        readonly timers: Timers;
    }
    export interface Browser
        extends Pick<RallarFacade, 'compareDeadline' | 'deadlineAfter' | 'session' | 'isConnected'> {
        readonly rooms: Pick<RallarFacade['rooms'], 'changeDirector' | 'current' | 'session' | 'state'>;
        readonly director: Pick<RallarFacade['director'], 'createRelay' | 'status'>;
        readonly rtc: Pick<RallarFacade['rtc'], 'disconnectPeer'>;
    }
    export interface View {
        readonly director: RallarDirectorStatus;
        readonly members: readonly TownMatchIdentity[];
        readonly departedIds: readonly string[];
        readonly appointmentEligibility: RallarGroupDirectorAppointmentEligibility;
    }
}

/** A seat that may hold the town's host role, with the room's director record as this browser last saw it. */
type HostCandidate = Pick<ResolveRoomDirectorSuccessionCommandInput, 'appointment' | 'succession' | 'seat'>;

/** Owns the room lease, authoritative membership observation and eligible director appointment. */
export class TownMatchRoom {
    private readonly dependencies: TownMatchRoom.Dependencies;
    private readonly roomRef: GroupRef;
    private readonly relay: RallarDirectorRelayHandle<null, null>;
    private readonly lifetime = new AbortController();
    private lastRefreshAt = 0;
    private previousGuestPeers = new Set<string>();

    constructor(dependencies: TownMatchRoom.Dependencies, roomRef: GroupRef) {
        this.dependencies = dependencies;
        this.roomRef = roomRef;
        this.relay = dependencies.browser.director.createRelay<null, null>({
            roomRef,
            topicId: 'app.grumpy-town.authority',
            intentTypeId: 'grumpy-town.authority.intent',
            outputTypeId: 'grumpy-town.authority.output',
            heartbeatIntervalMs: 750,
            snapshotIntervalMs: false
        });
    }

    getView(): TownMatchRoom.View {
        const browser = this.dependencies.browser;
        const snapshot = browser.rooms.current();
        const names = browser.rooms.state().members;
        const upperServerTime = browser.deadlineAfter(0);
        const usableMembers = snapshot?.members.filter((member) =>
            member.status === 'active' && member.role !== 'spectator' &&
            (!member.guestLease || (upperServerTime !== undefined && browser.isConnected() &&
                roomGuestAccessMode(snapshot.group, member, upperServerTime) !== 'expired'))
        );
        const members = snapshot && isSameGroupRef(snapshot.group, this.roomRef)
            ? snapshot.activeSessions.filter((session) =>
                session.status === 'active' && browser.compareDeadline(session.expiresAtEpochMs) === 'before' &&
                usableMembers?.some((member) => member.principalId === session.principalId)
            ).map((session) => ({
                id: session.principalId,
                sessionId: session.sessionId,
                displayName: snapshot.members.find((member) => member.principalId === session.principalId)?.guestLease
                    ?.displayName ||
                    names.find((member) => member.principalId === session.principalId)?.displayName ||
                    session.principalId
            })).sort((left, right) => left.id.localeCompare(right.id))
            : [];
        const departedIds = snapshot && isSameGroupRef(snapshot.group, this.roomRef)
            ? snapshot.members.filter((member) => member.status !== 'active').map((member) => member.principalId)
            : [];
        const session = browser.session();
        const candidate = session && this.resolveHostCandidate(session.clientId, session.sessionId, members);
        const appointmentEligibility: RallarGroupDirectorAppointmentEligibility =
            candidate && this.resolveCandidateCommand(candidate)
                ? { allowed: true, status: 'allowed' }
                : {
                    allowed: false,
                    status: 'not-authorized',
                    reason: toTownHostWaitReason(candidate?.appointment)
                };
        return { director: browser.director.status(this.roomRef), members, departedIds, appointmentEligibility };
    }

    /** Guests have a room-scoped identity. Closing their old channels cannot disrupt a different room. */
    reconcileGuestPeers(view: TownMatchRoom.View): void {
        const browser = this.dependencies.browser;
        const snapshot = browser.rooms.current();
        const local = browser.session();
        const localGuest = snapshot?.members.some((member) =>
            member.principalId === local?.clientId && member.guestLease
        );
        const next = new Set(
            view.members.filter((member) =>
                member.sessionId !== local?.sessionId &&
                (localGuest ||
                    snapshot?.members.some((candidate) => candidate.principalId === member.id && candidate.guestLease))
            ).map((member) => member.sessionId)
        );
        if (localGuest && !view.members.some((member) => member.sessionId === local?.sessionId)) {
            next.clear();
        }
        for (const peer of this.previousGuestPeers) {
            if (!next.has(peer)) {
                browser.rtc.disconnectPeer(peer);
            }
        }
        this.previousGuestPeers = next;
    }

    /**
     * Sends this seat's succession command; a town opened here first gets its host policy, then its host. Returns the
     * last command the server admitted, or why this seat has none to send.
     */
    async appoint(): Promise<Either<string, RoomDirectorSuccession.Command>> {
        const browser = this.dependencies.browser;
        const session = browser.session();
        const candidate = session &&
            this.resolveHostCandidate(session.clientId, session.sessionId, this.getView().members);
        const first = candidate && this.resolveCandidateCommand(candidate);
        if (!candidate || !first) {
            return Either.ofLeft('The town is waiting for an eligible host.');
        }
        const options = { signal: this.lifetime.signal };
        const changed = await browser.rooms.changeDirector(this.roomRef, first, crypto.randomUUID(), options);
        const next = first.operation === 'configure'
            ? this.resolveCandidateCommand({
                ...candidate,
                appointment: changed.appointment,
                succession: changed.succession
            })
            : undefined;
        if (next) {
            await browser.rooms.changeDirector(this.roomRef, next, crypto.randomUUID(), options);
        }
        await browser.rooms.session(this.roomRef).refresh(options);
        return Either.ofRight(next ?? first);
    }

    /** Refreshes authoritative presence and reports whether this browser should attempt appointment. */
    async refreshForRecovery(): Promise<boolean> {
        const browser = this.dependencies.browser;
        const now = this.dependencies.timers.nowMs();
        if (this.lifetime.signal.aborted || !browser.isConnected() || now - this.lastRefreshAt < 1000) {
            return false;
        }
        this.lastRefreshAt = now;
        await browser.rooms.session(this.roomRef).refresh({
            timeoutMs: TOWN_ROOM_REFRESH_TIMEOUT_MS,
            maxAttempts: 1,
            signal: this.lifetime.signal
        });
        if (this.lifetime.signal.aborted || !browser.isConnected()) {
            return false;
        }
        const view = this.getView();
        const snapshot = browser.rooms.current();
        if (
            view.director.isFresh || view.director.active || !snapshot || !isSameGroupRef(snapshot.group, this.roomRef)
        ) {
            return false;
        }
        const candidate = view.members.find((member) =>
            this.resolveHostCommand(member.id, member.sessionId, view.members)
        );
        return candidate !== undefined && candidate.sessionId === browser.session()?.sessionId;
    }

    stop(): void {
        this.lifetime.abort();
        this.relay.stop();
    }

    private resolveHostCommand(
        principalId: string,
        sessionId: string,
        members: readonly TownMatchIdentity[]
    ): RoomDirectorSuccession.Command | undefined {
        const candidate = this.resolveHostCandidate(principalId, sessionId, members);
        return candidate && this.resolveCandidateCommand(candidate);
    }

    /** A present, usable member of this room whose guest lease, if any, has not ended. */
    private resolveHostCandidate(
        principalId: string,
        sessionId: string,
        members: readonly TownMatchIdentity[]
    ): HostCandidate | undefined {
        const browser = this.dependencies.browser;
        const snapshot = browser.rooms.current();
        const member = snapshot?.members.find((candidate) => candidate.principalId === principalId);
        const present = members.some((candidate) => candidate.id === principalId && candidate.sessionId === sessionId);
        if (!snapshot || !isSameGroupRef(snapshot.group, this.roomRef) || !member || !present) {
            return undefined;
        }
        if (member.guestLease && browser.compareDeadline(member.guestLease.expiresAtEpochMs) !== 'before') {
            return undefined;
        }
        return {
            appointment: readRallarGroupDirectorAppointment(snapshot.group.metadata) ?? null,
            succession: readRoomDirectorSuccession(snapshot.group.metadata),
            seat: { principalId, sessionId, role: member.role }
        };
    }

    private resolveCandidateCommand(
        candidate: HostCandidate
    ): RoomDirectorSuccession.Command | undefined {
        return resolveRoomDirectorSuccessionCommand({
            ...candidate,
            initialPolicy: townHostPolicy,
            compareDeadline: this.dependencies.browser.compareDeadline
        });
    }
}
