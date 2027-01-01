import type { SessionOwnershipTrial } from './session-ownership-trial.mts';

/**
 * How long the server has to retire a socket once the event that retires it happened: a handover, the resume of a
 * paused process, a logout. It is no promised bound (D1132 and D1254 have the rulings on a reconnect); this value only
 * separates "closed on the event" from "never closed".
 */
export const SESSION_RETIREMENT_BOUND_MS = 5_000;

/** One scenario of the session ownership proof: the property it states and how it is carried out and judged. */
export interface SessionOwnershipScenario {
    readonly name: string;
    readonly property: string;
    /** Whether it waits until a faulted process's lease is provably lost, about two minutes: too long for a release lane. */
    readonly waitsOutLossBound: boolean;
    /**
     * Carries the scenario out and answers each way the trial's observations depart from the property, read from
     * the sockets as they stand at the end. A throw is a setup failure, which judges nothing.
     */
    readonly prove: (trial: SessionOwnershipTrial) => Promise<readonly string[]>;
}
