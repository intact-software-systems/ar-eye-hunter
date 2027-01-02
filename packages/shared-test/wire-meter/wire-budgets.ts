/** Each message of one topic that one member receives over its WebSocket. */
export interface MessageBudgetUnit {
    readonly kind: 'message';
    readonly role: string;
    readonly topicId: string;
}

/** Each renewal of a member's presence in an idle room of so many. */
export interface RoomRenewalBudgetUnit {
    readonly kind: 'room-renewal';
    readonly memberCount: number;
}

/** The most a member may receive for each unit of its traffic, and when a window can show it. */
export interface WireBudget {
    /** What the limits count, as the report names it. */
    readonly subject: string;
    readonly ruling: string;
    readonly workload: string;
    readonly unit: MessageBudgetUnit | RoomRenewalBudgetUnit;
    /** On the wire and before compression. */
    readonly maximumBytes: Readonly<{ wire: number; plain: number; }>;
    /** No run is judged outside them: another pace means other traffic. */
    readonly plausibleUnitsPerSecond: Readonly<{ minimum: number; maximum: number; }>;
}

export const TOWN_WORKLOAD = 'town-moving';
export const TOWN_MATCH_TOPIC_ID = 'room.fast.grumpy-town.match';
export const IDLE_ROOM_WORKLOAD = 'room-idle-1s';
export const IDLE_ROOM_MEMBER_COUNT = 2;

const TOWN_MATCH_FRAME_BUDGET: WireBudget = {
    subject: 'All that a moving Grumpy Town guest receives over the WebSocket, for each match frame',
    ruling: 'RW28, RW32',
    workload: TOWN_WORKLOAD,
    unit: { kind: 'message', role: 'guest', topicId: TOWN_MATCH_TOPIC_ID },
    // Before compression, twelve runs of the slim form had 5,625 to 5,689 B: at most 5,564 B a frame alone and 1,366 B a second of other
    // traffic, so about 5,760 B at 7 a second. The JSON form it replaced had 8,346 to 8,451 B.
    maximumBytes: { wire: 460, plain: 6_000 },
    // Recorded between PR 1574 and the slim form (PR 1656), 33 runs here and on GitHub's machines: 8.1 to 12.9 a second and 410
    // to 437 B. A frame alone is 375 to 392 B and all other traffic 380 to 436 B a second at any pace. So the dearest of both make
    // 454 B at 7 a second, or 463 B with a frame at the window's edge: any slower and that traffic could pass the limit by itself. The slim
    // form lies lower, 365 to 379 B in nine runs at 8.1 to 11.9 a second. A
    // host's agreement takes at most 15 sends a second (D1237); more means that live poses left RTC for the WebSocket, whose small
    // frames lower the bytes a frame.
    plausibleUnitsPerSecond: { minimum: 7, maximum: 15 }
};

const IDLE_ROOM_BUDGET: WireBudget = {
    subject: 'All that a member of an idle room of two receives, WebSocket and HTTP, for each renewal of its presence',
    ruling: 'RW26',
    workload: IDLE_ROOM_WORKLOAD,
    unit: { kind: 'room-renewal', memberCount: IDLE_ROOM_MEMBER_COUNT },
    maximumBytes: { wire: 2_250, plain: 7_500 },
    // A page renews 1 s after its last renewal ended: 0.95 a second on a quiet machine, 0.8 with 100 ms more round trip. That
    // took a renewal from 2,059 to 2,076 B on the wire (1%) and from 7,073 to 7,286 B before compression (3%). So the pace hardly
    // moves the figure, and only another workload falls outside.
    plausibleUnitsPerSecond: { minimum: 0.75, maximum: 1.05 }
};

export const WIRE_BUDGETS: readonly WireBudget[] = [TOWN_MATCH_FRAME_BUDGET, IDLE_ROOM_BUDGET];
