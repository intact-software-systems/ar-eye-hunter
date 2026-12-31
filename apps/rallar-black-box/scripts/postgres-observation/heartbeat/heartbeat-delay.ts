import { FULL_COHORT_AGENT_COUNT } from '../../../src/hetzner/full-cohort-waves.ts';
import { readLivenessCapture } from '../read-liveness-capture.ts';

// #1194. First 15 C heartbeats in the historical incident had a 39.351 s
// median duration. The delay precedes the real handler and holds no pool slot.
export const HEARTBEAT_DELAY_MS = 39351;
export class HeartbeatDelay {
    static forReplica(env: NodeJS.ProcessEnv): HeartbeatDelay | undefined {
        const mode = env.RALLAR_BLACK_BOX_HEARTBEAT_DELAY;
        if (mode === undefined) {
            return;
        }
        if (
            (mode !== 'early' && mode !== 'late') || env.RALLAR_BLACK_BOX_FORMATION_PRESSURE !== 'stalls' ||
            !readLivenessCapture(env) || !env.VITE_RALLAR_API_BASE_URL_C
        ) {
            throw new Error(
                'Heartbeat delay requires early or late with liveness capture and the replica C stall replay'
            );
        }
        const agents = Number(env.RALLAR_BLACK_BOX_SIGNALING_AGENTS ?? FULL_COHORT_AGENT_COUNT);
        if (agents !== FULL_COHORT_AGENT_COUNT) {
            throw new Error(
                `Heartbeat delay holds 15 heartbeats of replica C and needs ${FULL_COHORT_AGENT_COUNT} agents, not ${agents}`
            );
        }
        if (env.RALLAR_API_BASE_URL === env.VITE_RALLAR_API_BASE_URL_C) {
            return new HeartbeatDelay(mode);
        }
    }
    private readonly offsetMs: number;
    private start: number | undefined;
    private remaining = 15;
    constructor(mode: 'early' | 'late') {
        this.offsetMs = mode === 'early' ? 0 : 24000;
    }
    arm(atEpochMs: number): void {
        this.start ??= atEpochMs + this.offsetMs;
    }
    wait(atEpochMs: number): Promise<void> | undefined {
        if (this.start === undefined || atEpochMs < this.start || atEpochMs >= this.start + 4000 || !this.remaining) {
            return;
        }
        this.remaining--;
        return new Promise((resolve) => setTimeout(resolve, HEARTBEAT_DELAY_MS));
    }
}
