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
    /** On the wire, and before compression where a limit is accepted for it. */
    readonly maximumBytes: Readonly<{ wire: number; plain: number | undefined; }>;
    /**
     * No run is judged outside the minimum and the maximum: another pace means other traffic. The same traffic reads higher at a
     * slower pace, so a run above a limit counts as exceeded only from `minimumToExceed`.
     */
    readonly plausibleUnitsPerSecond: Readonly<{ minimum: number; minimumToExceed: number; maximum: number; }>;
}

export const TOWN_WORKLOAD = 'town-moving';
export const TOWN_MATCH_TOPIC_ID = 'app.grumpy-town.match';
export const IDLE_ROOM_WORKLOAD = 'room-idle-1s';
export const IDLE_ROOM_MEMBER_COUNT = 2;

const TOWN_MATCH_FRAME_BUDGET: WireBudget = {
    subject: 'All that a moving Grumpy Town guest receives over the WebSocket, for each match frame',
    ruling: 'RW26',
    workload: TOWN_WORKLOAD,
    unit: { kind: 'message', role: 'guest', topicId: TOWN_MATCH_TOPIC_ID },
    maximumBytes: { wire: 700, plain: undefined },
    // Recorded: 7.1 to 12.2 a second; 21 runs on GitHub's machines had 7.9 to 10.5 and 608 to 662 B. A frame alone is 415 to
    // 445 B and all other traffic 1,800 to 2,070 B a second at any pace. So unchanged traffic is about 640 to 705 B a frame at 8
    // a second and 535 to 585 B at 15, and on a slower machine it can pass the limit. A host's agreement takes at most 15 sends
    // a second (D1237); more means that live poses left RTC for the WebSocket, whose small frames took nine such runs down to
    // about 480 to 500 B, a fifth too low. Below about 6 a second this traffic cannot be within the limit, so a low figure there
    // means that some of it is missing: a host receives about 3 frames a second at 300 B.
    plausibleUnitsPerSecond: { minimum: 7, minimumToExceed: 8, maximum: 15 }
};

const IDLE_ROOM_BUDGET: WireBudget = {
    subject: 'All that a member of an idle room of two receives, WebSocket and HTTP, for each renewal of its presence',
    ruling: 'RW26',
    workload: IDLE_ROOM_WORKLOAD,
    unit: { kind: 'room-renewal', memberCount: IDLE_ROOM_MEMBER_COUNT },
    maximumBytes: { wire: 2_250, plain: 7_500 },
    // A page renews 1 s after its last renewal ended: 0.95 a second on a quiet machine, 0.8 with 100 ms more round trip, which
    // moved the bytes of a renewal by 1%. So the pace hardly moves the figure, and only another workload falls outside.
    plausibleUnitsPerSecond: { minimum: 0.75, minimumToExceed: 0.75, maximum: 1.05 }
};

export const WIRE_BUDGETS: readonly WireBudget[] = [TOWN_MATCH_FRAME_BUDGET, IDLE_ROOM_BUDGET];
