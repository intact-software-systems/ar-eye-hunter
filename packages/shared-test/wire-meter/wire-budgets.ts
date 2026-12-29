/** The most a member may receive over its WebSocket for each message of one topic, and when a window can show it. */
export interface WireBudget {
    /** What the limit counts, as the report names it. */
    readonly subject: string;
    readonly ruling: string;
    readonly workload: string;
    readonly role: string;
    readonly messageTopicId: string;
    readonly maximumBytesPerMessage: number;
    /** Above the maximum no run is judged; below the minimum only one within the limit, since a slow pace raises the figure. */
    readonly plausibleMessagesPerSecond: Readonly<{ minimum: number; maximum: number; }>;
}

export const TOWN_MATCH_TOPIC_ID = 'app.grumpy-town.match';

const TOWN_MATCH_FRAME_BUDGET: WireBudget = {
    subject: 'All that a moving Grumpy Town guest receives over the WebSocket, for each match frame',
    ruling: 'RW26',
    workload: 'town-moving',
    role: 'guest',
    messageTopicId: TOWN_MATCH_TOPIC_ID,
    maximumBytesPerMessage: 700,
    // Recorded: 7.1 to 12.2 a second; 21 runs on GitHub's machines had 7.9 to 10.5 and 608 to 662 B. A frame alone is 415 to
    // 445 B and all other traffic 1,800 to 2,070 B a second at any pace. So unchanged traffic is about 640 to 705 B a frame at 8
    // a second and 535 to 585 B at 15, and on a slower machine it can pass the limit. A host's agreement takes at most 15 sends
    // a second (D1237); more means that live poses left RTC for the WebSocket, whose small frames took nine such runs down to
    // about 480 to 500 B, a fifth too low.
    plausibleMessagesPerSecond: { minimum: 8, maximum: 15 }
};

export const WIRE_BUDGETS: readonly WireBudget[] = [TOWN_MATCH_FRAME_BUDGET];
