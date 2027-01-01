import type { GroupPresenceSession } from '@shared/api/group-types.ts';
import { AtMostOnceRuns } from '@shared/cache/at-most-once-runs.ts';

import type { DrawingInk } from '../drawing/ink.ts';
import { WorkshopGuest } from './guest/workshop-guest.ts';
import type { WorkshopHost } from './host/workshop-host.ts';
import type { WorkshopPacket } from './workshop-protocol.ts';
import { findWorkshopSeat } from './workshop-role.ts';
import type { WorkshopRole } from './workshop-role.ts';
import type { WorkshopTransport } from './workshop-transport.ts';

export namespace WorkshopReceiver {
    /** What the board shows of what the seat receives outside its role. */
    export interface Events {
        /** The host speaks another protocol; this page must reload. */
        showIncompatible(): void;
        showPreview(sender: string, stroke: DrawingInk | null): void;
    }

    export interface Dependencies {
        readonly own: string;
        readonly session: WorkshopRole.Dependencies['session'];
        readonly events: Events;
    }
}

/** More packets than the players of a room send while the later copy of one is still under way. */
const REMEMBERED_PACKETS = 1024;

/**
 * Routes what a seat receives under the current appointment: a packet from a seated peer to the seat's role, a
 * preview to the board, and another build's packet to a reload or a refusal.
 */
export class WorkshopReceiver {
    private readonly dependencies: WorkshopReceiver.Dependencies;
    private readonly lastPreview = new Map<string, number>();
    private readonly taken = new AtMostOnceRuns<string>({ maxKeys: REMEMBERED_PACKETS });

    constructor(dependencies: WorkshopReceiver.Dependencies) {
        this.dependencies = dependencies;
    }

    /** A new appointment numbers its previews afresh. */
    clearPreviews(): void {
        this.lastPreview.clear();
    }

    receive(role: WorkshopHost | WorkshopGuest | undefined, reception: WorkshopTransport.Reception): void {
        const { packet, senderId, sendNumber } = reception;
        const seat = findWorkshopSeat(this.dependencies.session, senderId);
        if (senderId === this.dependencies.own || role === undefined || !role.isConnected() || seat === undefined) {
            return;
        }
        packet.fold(
            (rejection) => this.receiveOtherBuild(role, rejection, senderId),
            (received) => {
                if (received.directorEpoch === role.director.epoch && this.isFirstCopy(senderId, sendNumber)) {
                    this.receivePacket(role, received, seat);
                }
            }
        );
    }

    /** The host answers what it receives, so the second copy of a packet would cost a second answer. */
    private isFirstCopy(senderId: string, sendNumber: number | undefined): boolean {
        if (sendNumber === undefined) {
            return true;
        }
        const packet = JSON.stringify([senderId, sendNumber]);
        const isFirst = !this.taken.isKnown(packet);
        this.taken.note(packet);
        return isFirst;
    }

    private receivePacket(
        role: WorkshopHost | WorkshopGuest,
        packet: WorkshopPacket,
        seat: GroupPresenceSession
    ): void {
        if (packet.type === 'incompatible') {
            if (seat.sessionId === role.director.sessionId) {
                this.dependencies.events.showIncompatible();
            }
        }
        else if (packet.type === 'preview') {
            this.receivePreview(role, packet, seat.sessionId);
        }
        else {
            role.receive(packet, seat);
        }
    }

    /** A guest whose host runs another build must reload; a host refuses a newcomer on another build. */
    private receiveOtherBuild(
        role: WorkshopHost | WorkshopGuest,
        rejection: WorkshopPacket.Rejection,
        sender: string
    ): void {
        if (role instanceof WorkshopGuest) {
            if (rejection !== 'malformed-packet' && sender === role.director.sessionId) {
                this.dependencies.events.showIncompatible();
            }
        }
        else if (rejection === 'other-protocol-hello') {
            role.refuseIncompatible(sender);
        }
    }

    private receivePreview(role: WorkshopRole, packet: WorkshopPacket.Preview, sender: string): void {
        const state = role.getState();
        if (
            state?.mode === 'drawing' && state.epoch === packet.epoch && state.players.includes(sender) &&
            packet.number > (this.lastPreview.get(sender) ?? 0)
        ) {
            this.lastPreview.set(sender, packet.number);
            this.dependencies.events.showPreview(sender, packet.stroke);
        }
    }
}
