import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { isALUnicastAddressedTo } from '../../al-contracts/is-al-unicast-addressed-to.ts';
import { matchesRallarServerWsSelector } from './matches-rallar-server-ws-selector.ts';
import type { RallarServerWsFanout, RallarServerWsTopicDeclarations } from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from './resolve-rallar-server-ws-topic-declaration.ts';
import { resolveRallarServerWsTopicFanout } from './resolve-rallar-server-ws-topic-fanout.ts';

/**
 * The fanouts the WS server publishes an admitted message on: each matching proxy route's own or the topic's, then
 * the topic's unless a matching route suppresses it or the message is a unicast addressed to the server, which ends at
 * its handlers (D57). The read is static: a route's runtime `authorize` or `targets` callback is not run, so a
 * suppressing route that skips at runtime still counts, and a route publishing to `outbox` counts even when it skips.
 */
export function computeRallarServerWsFanouts(
    declarations: RallarServerWsTopicDeclarations,
    message: ALMessage,
    serverPeerId: string
): readonly RallarServerWsFanout[] {
    const topicFanout = resolveRallarServerWsTopicFanout(
        resolveRallarServerWsTopicDeclaration(declarations.topics, message),
        declarations.defaultFanout
    );
    const routes = declarations.proxyRoutes.filter((route) => matchesRallarServerWsSelector(route.from, message));
    const routeFanouts = routes.map((route) => resolveRallarServerWsTopicFanout(route, topicFanout));
    return !isALUnicastAddressedTo(message, serverPeerId) &&
            !routes.some((route) => route.suppressDefaultFanout === true)
        ? [...routeFanouts, topicFanout]
        : routeFanouts;
}
