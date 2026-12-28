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
    // Recorded: 7.1 to 12.2 a second, and 8.1 to 10.5 in nine runs on GitHub's machines, which gave 619 to 662 B. A frame alone
    // is about 440 B and all other traffic 1,800 to 2,070 B a second at any pace, so unchanged traffic is about 665 to 700 B a
    // frame at 8 a second and 560 to 580 B at 15, and passes the limit somewhere between 7 and 8. A host's
    // agreement takes at most 15 sends a second (D1237); more means that live poses left RTC for the WebSocket, whose small
    // frames took six such runs down to about 500 B, a fifth too low.
    plausibleMessagesPerSecond: { minimum: 8, maximum: 15 }
};

export const WIRE_BUDGETS: readonly WireBudget[] = [TOWN_MATCH_FRAME_BUDGET];
