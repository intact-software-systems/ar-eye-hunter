import type { RallarConnectionOperations } from '../../rallar-connection-facade.ts';

/**
 * The time of day for who is present, by the server's clock, because a guest's seat has a beginning and an end there.
 * The device's own clock serves until the page knows that one.
 */
export function readPresenceEpochMs(browser: Pick<RallarConnectionOperations, 'deadlineAfter'>): number {
    return browser.deadlineAfter(0) ?? Date.now();
}
