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
    /** A room that does nothing for longer is not in play. */
    readonly longestPauseMs: number;
}

export interface PlayedAction {
    /** Who acted, counted from 1. */
    readonly player: number;
    readonly startedAtEpochMs: number;
    /** Until the last of the watched pages showed the action. */
    readonly shownAfterMs: number;
}

/** How long the API took to answer a page's requests, in ms. */
export interface AnswerTimes {
    /** `GET /api/time`, which reads no database. A page whose answers are slow does not connect at all. */
    readonly clock: readonly number[];
    readonly other: readonly number[];
}

/** What the pages of one room sent each other through the server. */
export interface MessageTimes {
    /** From the sender's socket to each receiver's, in ms. */
    readonly arrivedAfterMs: readonly number[];
    /**
     * Messages that reached no other page: their lifetime ended on the way, a newer value replaced them, only the server
     * reads them, or nobody else was there yet.
     */
    readonly unseen: number;
}

/** One link from a page straight to another player's page. */
export interface PeerLinkRecord {
    readonly state: RTCPeerConnectionState;
    readonly signalingState: RTCSignalingState;
    /** Null when it never opened. */
    readonly openedAfterMs: number | null;
    /** The kinds of way the page found to itself, such as `host`, `srflx` and `relay`. */
    readonly ownCandidates: readonly string[];
    /** The kinds of way to the other page. Those the game holds back until the other page's answer are not among them. */
    readonly otherCandidates: readonly string[];
}

/** What one player's page went through; the socket closes are those during play. */
export interface PageRecord {
    readonly socketCloses: number;
    /** How often each kind of error came. Its text could hold a room code. */
    readonly pageErrors: Readonly<Record<string, number>>;
    readonly tooManyRequests: number;
    readonly serverErrors: number;
    /** Clock requests that the page gave up on, or that failed. They have no time to report. */
    readonly unansweredClockRequests: number;
    readonly answersWhileGathering: AnswerTimes;
    readonly answersWhilePlaying: AnswerTimes;
    /** As its room was lost, otherwise as the page was left. Null when the page did not answer. */
    readonly peerLinks: readonly PeerLinkRecord[] | null;
}

export interface RoomRun extends PlayerRoom {
    readonly messages: { readonly whileGathering: MessageTimes; readonly whilePlaying: MessageTimes; };
    /** From the first page opening until all players were seated, or null when that never came. */
    readonly seatedAfterMs: number | null;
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
