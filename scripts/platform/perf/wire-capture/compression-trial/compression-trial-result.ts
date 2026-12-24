export interface TrialBytes {
    /** What the page's frames held, uncompressed. */
    readonly frames: number;
    /** What the connection carried. */
    readonly wire: number;
}

export interface TrialMember {
    readonly role: string;
    readonly received: TrialBytes;
    readonly sent: TrialBytes;
}

export interface TrialResult {
    readonly workload: string;
    readonly mode: string;
    readonly repeat: number;
    readonly seconds: number;
    readonly apiCpuMs: number;
    readonly apiRssBytes: number;
    readonly members: readonly TrialMember[];
}
