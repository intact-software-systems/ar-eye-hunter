import type { ALMessage } from '../../al-contracts/al-contract.ts';

/**
 * The message without the fields a carrier or relay rewrites per copy: its forwarding hints, its constraints (a hop
 * count each forwarder decrements, a deadline an outbox adds) and its diagnostics. Two copies of one message agree on
 * the rest.
 */
export function toALMessageWithoutTransport(message: ALMessage): ALMessage {
    const { forwarding: _forwarding, constraints: _constraints, diagnostics: _diagnostics, ...content } = message;
    return content;
}
