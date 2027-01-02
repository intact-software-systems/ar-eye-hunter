import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import { isWorldMotion } from '../challenges/challenge-world.ts';
import type { WorldMotion } from '../challenges/challenge-world.ts';
import { decodeDrawingContribution } from '../drawing/drawing-event.ts';
import type { DrawingContribution } from '../drawing/drawing-event.ts';
import { decodeDrawingInk } from '../drawing/ink.ts';
import type { DrawingInk } from '../drawing/ink.ts';
import type { WorkshopRound } from './workshop-round.ts';

/** Peers must understand the same board keys, drawing rules and packet shapes to share a round. */
export const WORKSHOP_PROTOCOL = 9;

export const WORKSHOP_CHANNEL = {
    topicId: 'room.fast.dropworks',
    typeId: 'room.dropworks.v1',
    purpose: 'notification',
    access: 'members'
} as const;

/**
 * Whom a packet is for, and which of its sender's packets it is. RTC offers a packet to every peer of the page's rooms,
 * so each packet names its room and seats; builds of different protocols read each other's envelope.
 */
export interface WorkshopEnvelope {
    readonly roomRef: GroupRef;
    readonly recipientPeerIds: readonly string[];
    /** The copies of one packet carry the same number, and no other packet of this sender does. */
    readonly sendNumber: number;
}

export namespace WorkshopPacket {
    /** A guest asks the host for the state of its join; the host answers with state or a pulse. */
    export interface Hello {
        readonly type: 'hello';
        readonly directorEpoch: number;
        readonly join: number;
        readonly epoch: number;
        /** The round revision the guest holds; -1 before it holds any. */
        readonly revision: number;
        readonly sequence: number;
    }

    export interface Action {
        readonly type: 'action';
        readonly directorEpoch: number;
        readonly command: WorkshopCommand;
    }

    export interface State {
        readonly type: 'state';
        readonly directorEpoch: number;
        readonly state: WorkshopRound.State;
        /** Each guest's join the host has confirmed. */
        readonly joins: Readonly<Record<string, number>>;
        readonly sequence: number;
        readonly motion: WorldMotion | null;
        readonly frameNumber: number;
    }

    /** The host's answer to a hello whose revision is current. */
    export interface Pulse {
        readonly type: 'pulse';
        readonly directorEpoch: number;
        readonly epoch: number;
        readonly revision: number;
        readonly sequence: number;
    }

    export interface Incompatible {
        readonly type: 'incompatible';
        readonly directorEpoch: number;
    }

    /** A stroke a player is drawing now; null clears it. */
    export interface Preview {
        readonly type: 'preview';
        readonly directorEpoch: number;
        readonly epoch: number;
        readonly number: number;
        readonly stroke: DrawingInk | null;
    }

    export interface Motion {
        readonly type: 'motion';
        readonly directorEpoch: number;
        readonly epoch: number;
        readonly number: number;
        readonly motion: WorldMotion;
    }

    /** Packets that carry the round. */
    export type Control = Hello | Action | State | Pulse | Incompatible;
    /** Packets that show what moves now; the next one makes up for a lost one. */
    export type Live = Preview | Motion;

    /** `other-protocol-hello` is the one packet from another build the host answers. */
    export type Rejection = 'malformed-packet' | 'other-protocol' | 'other-protocol-hello';
}

export type WorkshopPacket = WorkshopPacket.Control | WorkshopPacket.Live;

export namespace WorkshopCommand {
    export interface Reserve {
        readonly kind: 'reserve';
        readonly strokeId: string;
    }

    export interface Contribution {
        readonly kind: 'contribution';
        readonly event: DrawingContribution;
    }

    export interface Release {
        readonly kind: 'release';
        readonly strokeId: string;
    }

    export interface Ready {
        readonly kind: 'ready';
        readonly ready: boolean;
    }

    export type Body = Reserve | Contribution | Release | Ready | WorkshopRound.AttemptCommand;
}

/**
 * One seat's request to the host: `seq` orders it, `join` names the connection, `epoch` the attempt and `sequence`
 * the drawing it saw.
 */
export type WorkshopCommand = WorkshopCommand.Body & {
    readonly seq: number;
    readonly join: number;
    readonly epoch: number;
    readonly sequence: number;
};

/** Decodes one received packet; a packet from another build is told apart from a malformed one. */
export function decodeWorkshopPacket(value: unknown): Either<WorkshopPacket.Rejection, WorkshopPacket> {
    if (!isApiJsonObject(value)) {
        return Either.ofLeft('malformed-packet');
    }
    // Another build's packet is recognised by its protocol alone: its other fields may have any shape.
    if (value.protocol !== WORKSHOP_PROTOCOL) {
        return Either.ofLeft(value.type === 'hello' ? 'other-protocol-hello' : 'other-protocol');
    }
    if (!isSafeInteger(value.directorEpoch)) {
        return Either.ofLeft('malformed-packet');
    }
    const packet = decodePacketByType(value, value.directorEpoch);
    return packet === undefined ? Either.ofLeft('malformed-packet') : Either.ofRight(packet);
}

export function decodeWorkshopEnvelope(value: unknown): WorkshopEnvelope | undefined {
    if (!isApiJsonObject(value)) {
        return undefined;
    }
    const roomRef = decodeRoomRef(value.roomRef);
    const { recipientPeerIds, sendNumber } = value;
    return roomRef !== undefined && isStringList(recipientPeerIds) && isSafeInteger(sendNumber)
        ? { roomRef, recipientPeerIds, sendNumber }
        : undefined;
}

function decodePacketByType(value: ApiJsonObject, directorEpoch: number): WorkshopPacket | undefined {
    switch (value.type) {
        case 'hello':
            return decodeHello(value, directorEpoch);
        case 'action': {
            const command = decodeWorkshopCommand(value.command);
            return command && { type: 'action', directorEpoch, command };
        }
        case 'state':
            return decodeState(value, directorEpoch);
        case 'pulse':
            return decodePulse(value, directorEpoch);
        case 'incompatible':
            return { type: 'incompatible', directorEpoch };
        case 'preview':
            return decodePreview(value, directorEpoch);
        case 'motion':
            return decodeMotion(value, directorEpoch);
        default:
            return undefined;
    }
}

function decodeHello(value: ApiJsonObject, directorEpoch: number): WorkshopPacket.Hello | undefined {
    const { join, epoch, revision, sequence } = value;
    return isSafeInteger(join) && isSafeInteger(epoch) && isSafeInteger(revision) && isSafeInteger(sequence)
        ? { type: 'hello', directorEpoch, join, epoch, revision, sequence }
        : undefined;
}

function decodePulse(value: ApiJsonObject, directorEpoch: number): WorkshopPacket.Pulse | undefined {
    const { epoch, revision, sequence } = value;
    return isSafeInteger(epoch) && isSafeInteger(revision) && isSafeInteger(sequence)
        ? { type: 'pulse', directorEpoch, epoch, revision, sequence }
        : undefined;
}

function decodeState(value: ApiJsonObject, directorEpoch: number): WorkshopPacket.State | undefined {
    const { sequence, frameNumber, motion } = value;
    const state = decodeRoundState(value.state);
    const joins = decodeCounters(value.joins);
    if (
        state === undefined || joins === undefined || !isSafeInteger(sequence) || !isSafeInteger(frameNumber) ||
        (motion !== null && !isWorldMotion(motion))
    ) {
        return undefined;
    }
    return { type: 'state', directorEpoch, state, joins, sequence, motion, frameNumber };
}

function decodeRoundState(value: unknown): WorkshopRound.State | undefined {
    if (!isApiJsonObject(value)) {
        return undefined;
    }
    const { board, epoch, revision, mode, ready, players, frozenSequence, result } = value;
    const seen = decodeCounters(value.seen);
    if (
        typeof board !== 'string' || !isSafeInteger(epoch) || !isSafeInteger(revision) || !isRoundMode(mode) ||
        !isStringList(ready) || !isStringList(players) || seen === undefined || !isSafeInteger(frozenSequence) ||
        typeof result !== 'string'
    ) {
        return undefined;
    }
    return { board, epoch, revision, mode, ready: [...ready], players: [...players], seen, frozenSequence, result };
}

function decodePreview(value: ApiJsonObject, directorEpoch: number): WorkshopPacket.Preview | undefined {
    const { epoch, number, stroke } = value;
    const ink = stroke === null ? null : decodeDrawingInk(stroke).right;
    return isSafeInteger(epoch) && isSafeInteger(number) && ink !== undefined
        ? { type: 'preview', directorEpoch, epoch, number, stroke: ink }
        : undefined;
}

function decodeMotion(value: ApiJsonObject, directorEpoch: number): WorkshopPacket.Motion | undefined {
    const { epoch, number, motion } = value;
    return isSafeInteger(epoch) && isSafeInteger(number) && isWorldMotion(motion)
        ? { type: 'motion', directorEpoch, epoch, number, motion }
        : undefined;
}

function decodeWorkshopCommand(value: unknown): WorkshopCommand | undefined {
    if (!isApiJsonObject(value)) {
        return undefined;
    }
    const { seq, join, epoch, sequence } = value;
    if (!isSafeInteger(epoch)) {
        return undefined;
    }
    const body = decodeCommandBody(value, epoch);
    return body !== undefined && isSafeInteger(seq) && isSafeInteger(join) && isSafeInteger(sequence)
        ? { ...body, seq, join, epoch, sequence }
        : undefined;
}

function decodeCommandBody(value: ApiJsonObject, epoch: number): WorkshopCommand.Body | undefined {
    switch (value.kind) {
        case 'reserve':
        case 'release':
            return typeof value.strokeId === 'string' ? { kind: value.kind, strokeId: value.strokeId } : undefined;
        case 'contribution': {
            const event = decodeDrawingContribution(value.event).right;
            return event && { kind: 'contribution', event };
        }
        case 'ready':
            return typeof value.ready === 'boolean' ? { kind: 'ready', ready: value.ready } : undefined;
        case 'board':
            return typeof value.board === 'string' ? { kind: 'board', epoch, board: value.board } : undefined;
        case 'edit':
            return { kind: 'edit', epoch };
        default:
            return undefined;
    }
}

function decodeRoomRef(value: unknown): GroupRef | undefined {
    if (!isApiJsonObject(value)) {
        return undefined;
    }
    const { applicationId, workspaceId, groupId } = value;
    return typeof applicationId === 'string' && typeof workspaceId === 'string' && typeof groupId === 'string'
        ? { applicationId, workspaceId, groupId }
        : undefined;
}

function decodeCounters(value: unknown): Record<string, number> | undefined {
    if (!isApiJsonObject(value)) {
        return undefined;
    }
    const entries = Object.entries(value);
    return entries.every((entry): entry is [string, number] => isSafeInteger(entry[1]))
        ? Object.fromEntries(entries)
        : undefined;
}

function isRoundMode(value: ApiJsonValue): value is WorkshopRound.Mode {
    return value === 'drawing' || value === 'running' || value === 'finished';
}

function isStringList(value: unknown): value is readonly string[] {
    return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function isSafeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value);
}
