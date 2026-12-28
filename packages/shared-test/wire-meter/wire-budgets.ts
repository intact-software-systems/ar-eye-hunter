/** The most a member may receive over its WebSocket for each message of one topic, and when a window can show it. */
export interface WireBudget {
    /** What the limit counts, as the report names it. */
    readonly subject: string;
    readonly ruling: string;
    readonly workload: string;
    readonly role: string;
    readonly messageTopicId: string;
    readonly maximumBytesPerMessage: number;
    /** Outside this pace the bytes per message say more about the pace than about the traffic. */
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
    // Recorded: 9.3 to 12.2 a second. Traffic other than match frames costs about 2 KB a second at any pace, so below about
    // 7.8 unchanged traffic is over the limit. A host's agreement takes at most 15 sends a second (D1237); more means that
    // live poses left RTC for the WebSocket. Three such runs had 17.6 to 18.5 a second and 494 to 500 B, a fifth too low.
    plausibleMessagesPerSecond: { minimum: 8, maximum: 15 }
};

export const WIRE_BUDGETS: readonly WireBudget[] = [TOWN_MATCH_FRAME_BUDGET];
