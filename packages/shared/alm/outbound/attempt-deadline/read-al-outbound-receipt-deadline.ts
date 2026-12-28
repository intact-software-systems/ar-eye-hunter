import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { ALOutboundPendingAckSnapshot } from '../../al-runtime-state-snapshots.ts';
import type { ALOutboundAdmissionStore, ALOutboundRepairReadDto } from '../admission/al-outbound-admission-store.ts';
import type { ALOutboundDispatchPlan, ALOutboundMessageRuntime } from '../al-outbound-message-runtime.ts';
import {
    computeALOutboundAttemptDeadline,
    computeALOutboundRecipientDeadline,
    type ALOutboundAttemptDeadline
} from './compute-al-outbound-attempt-deadline.ts';
import { readALOutboundRecipientWaits } from './read-al-outbound-recipient-waits.ts';
import { readALOutboundSendAttemptHeld } from './read-al-outbound-send-attempt-held.ts';
import { readALOutboundWaitingAttempt } from './read-al-outbound-waiting-attempt.ts';

export interface ReadALOutboundReceiptDeadlineInput<TPrepared> {
    readonly msg: ALMessage;
    readonly read: ALOutboundRepairReadDto<TPrepared>;
    readonly pending: ALOutboundPendingAckSnapshot;
    readonly nowMs: number;
    readonly hopChannels: ALOutboundMessageRuntime.HopChannels<TPrepared> | undefined;
    /** How a first dispatch no carrier could take yet planned the message; undefined where none waits so. */
    readonly planWaitingMessage: ((msg: ALMessage) => ALOutboundDispatchPlan<TPrepared>) | undefined;
}

/**
 * What the receipt's deadline does. One that has charged nothing waits while every copy of the dispatch that opened it is
 * still queued, those the message is planned with now. Once a copy left for a recipient still owed, or waits for one at an
 * open channel, each recipient's own wait decides (`computeALOutboundRecipientDeadline`). Otherwise the copies of a
 * dispatch that waited for its carrier count too, and start the receipt's first window when the first of them leaves.
 */
export async function readALOutboundReceiptDeadline<TPrepared>(
    admissionStore: Pick<ALOutboundAdmissionStore<TPrepared>, 'namespace' | 'readWork' | 'readWorkSnapshot'>,
    input: ReadALOutboundReceiptDeadlineInput<TPrepared>
): Promise<ALOutboundAttemptDeadline> {
    const { read, pending, nowMs } = input;
    const toDeadline = (held: boolean) => computeALOutboundAttemptDeadline({ budget: pending, held, nowMs });
    const attempt = pending.attempts === 0 && pending.firstAttempt !== null && read.plan !== undefined
        ? { ...pending.firstAttempt, msgId: pending.msgId }
        : undefined;
    const preparedMessages = read.plan?.preparedMessages ?? [];
    if (attempt && await readALOutboundSendAttemptHeld(admissionStore, { ...attempt, preparedMessages })) {
        return toDeadline(true);
    }
    const waits = (await readALOutboundRecipientWaits(admissionStore, input))?.waits ?? [];
    if (waits.some(({ kind }) => kind !== 'uncopied')) {
        return computeALOutboundRecipientDeadline({ budget: pending, waits, nowMs });
    }
    if (attempt === undefined) {
        return toDeadline(false);
    }
    const plan = input.planWaitingMessage?.(input.msg);
    const waiting = plan === undefined ? undefined : await readALOutboundWaitingAttempt(admissionStore, {
        attempt,
        sendEffectIds: read.storedMessage?.sendEffectIds ?? [],
        preparedMessages: plan.preparedMessages
    });
    const firstDeadlineAtMs = waiting?.kind === 'left' ? waiting.firstLeftAtMs + pending.timeoutMs : nowMs;
    return waiting?.kind !== 'held' && firstDeadlineAtMs > nowMs
        ? {
            kind: 'wait',
            next: { attempts: 0, deadlineAtMs: Math.min(firstDeadlineAtMs, nowMs + pending.timeoutMs) }
        }
        : toDeadline(waiting?.kind === 'held');
}
