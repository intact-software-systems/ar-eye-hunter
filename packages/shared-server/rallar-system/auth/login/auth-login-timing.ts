import type { RallarTimingDetails } from '../../observability/timing.ts';

type LoginPhase =
    | 'ingressMs'
    | 'lookupMs'
    | 'admissionMs'
    | 'verificationMs'
    | 'otherMs'
    | 'sessionIssueMs'
    | 'responseMs';

/** Exclusive intervals for one HTTP login. A verifier upgrade may repeat the lookup and proof. */
export class AuthLoginTiming {
    private readonly now: () => number;
    private readonly durations: Partial<Record<LoginPhase, number>> = {};
    private phase: LoginPhase = 'ingressMs';
    private startedAt: number;

    constructor(startedAt: number, now: () => number) {
        this.startedAt = startedAt;
        this.now = now;
    }

    enter(phase: LoginPhase): void {
        this.completePhase(this.now());
        this.phase = phase;
    }

    finish(endedAt: number): RallarTimingDetails {
        this.completePhase(endedAt);
        return { ...this.durations };
    }

    private completePhase(endedAt: number): void {
        this.durations[this.phase] = (this.durations[this.phase] ?? 0) + (endedAt - this.startedAt);
        this.startedAt = endedAt;
    }
}
