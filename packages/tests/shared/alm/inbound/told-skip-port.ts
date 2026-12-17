import type { CreateInboundTestRuntimeInput } from '../inbound-runtime-test-fixture.ts';

/** Why a session tells its app it moved past sequences it will never deliver. */
export type ToldSkipReason = 'gave-up' | 'held-message-expired' | 'held-message-replaced';

/** One range of an ordered conversation a session told its app it skipped. */
export interface ToldSkip {
    readonly fromSeq: number;
    readonly throughSeq: number;
    readonly reason: ToldSkipReason;
}

/**
 * The one place the tests hear the skips a session tells its app: the runtime input that passes each to `onSkip`.
 * `main` tells an app of no skip, so nothing is connected and every skip reads as untold; the session's skip callback
 * that slice 2 of #1195 adds is connected here, and nowhere else.
 */
export function toToldSkipListener(onSkip: (skip: ToldSkip) => void): Partial<CreateInboundTestRuntimeInput> {
    return {};
}
