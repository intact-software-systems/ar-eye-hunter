import type { EdgeTrialParticipant } from '../run/run-edge-trial.ts';

/** When each message's sender first gave a copy of it to a data channel, by the message's key. */
export function toFirstCopyTimes(participants: readonly EdgeTrialParticipant[]): ReadonlyMap<string, number> {
    const firstAtMs = new Map<string, number>();
    for (const { sends, framesSent } of participants) {
        const own = new Set(sends.map(({ key }) => key));
        for (const { keys, atMs } of framesSent) {
            keys.filter((key) => own.has(key) && !firstAtMs.has(key)).forEach((key) => firstAtMs.set(key, atMs));
        }
    }
    return firstAtMs;
}
