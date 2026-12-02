import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { isALControlIdentityConflict, toALIdentityConflictNack } from '../../delivery/al-control-identity-conflict.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';

/** What answers a refused control's sender: the runtime's own carrier, id source, clock and loss counter. */
export type SendALInboundIdentityConflictNackDependencies = Pick<
    ALInboundMessageRuntime.Dependencies,
    'sendControlMessages' | 'effectPreparation' | 'clock' | 'parkLosses'
>;

/**
 * Tells a control's sender, when `answer` refused the control because another control holds its identity, that it
 * did; any other answer sends nothing. The NACK is best-effort (ruled 2026-11-29): the refusal is already decided and
 * the sender keeps no row the NACK could settle, so a carrier that cannot take it drops it, counted with the NACKs
 * dropped for want of a socket, and the refusal stands.
 */
export async function sendALInboundIdentityConflictNack(
    dependencies: SendALInboundIdentityConflictNackDependencies,
    control: ALMessage,
    // An `onControlMessage` that answers nothing returns void.
    answer: Parameters<typeof isALControlIdentityConflict>[0] | void
): Promise<void> {
    if (answer === undefined || !isALControlIdentityConflict(answer)) {
        return;
    }
    const { effectPreparation, clock } = dependencies;
    const nack = toALIdentityConflictNack({
        control,
        selfPeerId: effectPreparation.selfPeerId,
        nackMsgId: effectPreparation.newControlId(),
        nowMs: clock.nowMs()
    });
    try {
        await dependencies.sendControlMessages([nack]);
    }
    catch (error) {
        dependencies.parkLosses?.recordDroppedIdentityConflictNack();
        console.warn(
            `Identity-conflict NACK for control ${control.id.msgId} from ${control.id.senderId} was not handed off`,
            error
        );
    }
}
