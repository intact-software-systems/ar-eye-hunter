import type { RallarServerWsFanout, RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';

/** A declaration's or a proxy route's own fanout, else the fanout it falls back to. */
export function resolveRallarServerWsTopicFanout(
    declaration: Pick<RallarServerWsTopicDeclarations.Topic, 'fanout'> | undefined,
    fallbackFanout: RallarServerWsFanout
): RallarServerWsFanout {
    return declaration?.fanout ?? fallbackFanout;
}
