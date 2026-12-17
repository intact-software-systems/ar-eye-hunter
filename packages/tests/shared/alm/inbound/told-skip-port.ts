import type { CreateInboundTestRuntimeInput } from '../inbound-runtime-test-fixture.ts';

/**
 * Why a session tells its app it moved past sequences it will never deliver. Two reasons were ruled on 2026-12-17 and
 * carry working names until slice 2 decides them: `held-message-refused`, for a held message the page refuses at
 * delivery, and `started-here`, the one notice of a page with no stored position that the conversation starts at the
 * first copy it delivered or skipped; that notice's `throughSeq` is the sequence before it.
 */
export type ToldSkipReason = 'gave-up' | 'held-message-expired' | 'held-message-replaced' | 'held-message-refused' | 'started-here';

/** One range of an ordered conversation a session told its app it skipped, the conversation named as the app knows it. */
export interface ToldSkip {
    readonly orderingKey: string;
    readonly senderId: string;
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
