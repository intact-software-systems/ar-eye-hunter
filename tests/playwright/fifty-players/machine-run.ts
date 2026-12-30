import type { MachinePlace, PlayerRoom } from './compute-player-rooms.ts';

/** `local` plays against servers this machine starts, `live` against the deployed games. */
export type PlayTarget = 'local' | 'live';

/** What every machine of one run was asked for. */
export interface PlayPlan {
    readonly target: PlayTarget;
    readonly players: number;
    readonly playSeconds: number;
    /** An action that another player's page does not show within this time loses the room. */
    readonly shownWithinMs: number;
}

export interface PlayedAction {
    readonly startedAtEpochMs: number;
    /** Until the last of the other players' pages showed the action. */
    readonly shownAfterMs: number;
}

/** What one player's page went through; the socket closes are those during play. */
export interface PageRecord {
    readonly socketCloses: number;
    readonly pageErrors: readonly string[];
    readonly tooManyRequests: number;
    readonly serverErrors: number;
}

export interface RoomRun extends PlayerRoom {
    /** Null when the room never came into play. */
    readonly inPlay: { readonly fromEpochMs: number; readonly untilEpochMs: number; } | null;
    readonly actions: readonly PlayedAction[];
    readonly pages: readonly PageRecord[];
    /** Why the room was lost, or null. */
    readonly failure: string | null;
}

export interface ProcessorLoad {
    readonly processors: number;
    /** Shares of all processors together, from 0 to 1. */
    readonly averageBusyShare: number;
    readonly highestBusyShare: number;
}

/** The file one machine writes. It holds no account, invitation, room code or address. */
export interface MachineRun extends MachinePlace {
    readonly plan: PlayPlan;
    readonly rooms: readonly RoomRun[];
    readonly processorLoad: ProcessorLoad;
}
