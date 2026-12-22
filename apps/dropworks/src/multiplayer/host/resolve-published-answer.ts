import type { WorkshopPacket } from '../workshop-protocol.ts';

/**
 * The answer that changes nothing and so need not wait behind a save: a guest whose join the host admitted, in the
 * published attempt and with no later drawing, is told the round last published. Undefined when the hello must take its
 * turn.
 */
export function resolvePublishedAnswer(
    published: WorkshopPacket.State | undefined,
    hello: WorkshopPacket.Hello,
    sender: string
): WorkshopPacket.State | WorkshopPacket.Pulse | undefined {
    if (
        published === undefined || published.joins[sender] !== hello.join || published.state.epoch !== hello.epoch ||
        hello.sequence > published.sequence || hello.revision > published.state.revision
    ) {
        return undefined;
    }
    return hello.revision === published.state.revision ? toPulse(published) : published;
}

/** Names the round a guest already holds instead of sending it again. */
export function toPulse(state: WorkshopPacket.State): WorkshopPacket.Pulse {
    return {
        type: 'pulse',
        directorEpoch: state.directorEpoch,
        epoch: state.state.epoch,
        revision: state.state.revision,
        sequence: state.sequence
    };
}
