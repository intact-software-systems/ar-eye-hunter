import type { EdgeTrialPageRecord } from '../edge-trial-contract.ts';

/** What the page's process had used by one time. */
export interface PageCostReading {
    readonly atMs: number;
    /** Of the main thread. */
    readonly taskS: number;
    /** Processor time in ms of every thread of the process, by the thread's name. */
    readonly threads: Readonly<Record<string, number>>;
}

/** What the measured page did below its own code. */
export interface MeasuredPageCounts {
    /** Random ids given as recorded, and those that the recording has none for, by the way to them. */
    pinned: number;
    readonly unpinned: Record<string, number>;
    /** Tries of the product's channels to send, by channel, answer and reason. */
    readonly tries: Record<string, number>;
    /** Frames that reached a data channel of the browser, joined ones as one. */
    sent: number;
    /** On a channel that already held the product's limit, and taking a channel over it. */
    sentPastLimit: number;
    sentOverLimit: number;
    /** The most bytes that one channel held, the frame just sent among them. */
    mostUnsent: number;
}

export interface NeighbourNotes {
    sent: number;
    sentBytes: number;
    /** How much later than recorded each frame was sent. */
    readonly lateMs: number[];
    /** Frames that found their channel closed. */
    unsent: number;
    /** Answers whose copy had not come by the time they were due, and those whose copy never came. */
    held: number;
    neverFreed: number;
    readonly opened: [link: string, channel: string, atMs: number][];
    /** Each copy of a message that went to the measured page. */
    readonly copies: [messageKey: string, atMs: number][];
}

/** One frame that the neighbours got from the measured page. */
export interface NeighbourFrame {
    readonly link: string;
    readonly channel: string;
    readonly atMs: number;
    readonly text: string;
}

export interface RoomCheck {
    /** Rooms put together from a change, and changes that no room could be put together from. */
    put: number;
    gaps: number;
    /** Rooms that the bench's server also sent, and those of them that differ. */
    checked: number;
    wrong: number;
}

export interface SocketCounts {
    end: string;
    clocks: number;
    in: number;
    out: number;
    outBytes: number;
    /** Answers whose question the page has not sent. */
    waiting: number;
    latestMs: number;
}

/** One recorded page as it ran in Chromium. Times are ms from the page's opening. */
export interface PageReplay {
    /** The recording's folder and page. */
    readonly folder: string;
    readonly name: string;
    /** The version of the browser. */
    readonly chromium: string;
    /** The first copy of a message, the last one that came, and the end. */
    readonly firstMs: number;
    readonly lastMs: number;
    readonly endMs: number;
    readonly epochMs: number;
    readonly costs: readonly PageCostReading[];
    readonly record: EdgeTrialPageRecord;
    readonly roomCheck: RoomCheck;
    readonly seen: MeasuredPageCounts;
    readonly socketFrames: SocketCounts;
    readonly errors: readonly string[];
    readonly consoleLines: Readonly<Record<string, number>>;
    /** What went wrong in the replay itself. */
    readonly odd: readonly string[];
    /** Requests that got another answer than the one recorded for them, and recorded ones that the page did not make. */
    readonly asked: readonly string[];
    readonly unasked: readonly string[];
    readonly peer: NeighbourNotes;
    readonly got: readonly NeighbourFrame[];
}
