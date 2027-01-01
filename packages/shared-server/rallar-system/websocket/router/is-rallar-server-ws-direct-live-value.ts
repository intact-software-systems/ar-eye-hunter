import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALUnicastAddressedTo } from '@shared/al-contracts/is-al-unicast-addressed-to.ts';
import { isALVolatileBestEffortPublication } from '@shared/al-contracts/publication/is-al-volatile-best-effort-publication.ts';
import { findUnsupportedDirectDeliverySetting } from '@shared/api/ws-topic-policy/find-unsupported-direct-delivery-setting.ts';
import { matchesRallarServerWsSelector } from '@shared/api/ws-topic-policy/matches-rallar-server-ws-selector.ts';
import type { RallarServerWsTopicDeclarations } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicFanout } from '@shared/api/ws-topic-policy/resolve-rallar-server-ws-topic-fanout.ts';

import type { RallarServerWsTopicRegistry } from './rallar-server-ws-topic-registry.ts';

/**
 * Whether the server passes the message on at once as a live value and stores it nowhere (D1518). That holds on every
 * topic whose message needs nothing before its recipients but the check of its room. What the topic's `validate` or
 * `authorize`, a proxy rule, a grant or the server itself must see first takes the stored path, and so does a value that
 * names no room or asks for more than it would get.
 */
export function isRallarServerWsDirectLiveValue(
    message: ALMessage,
    registry: Pick<RallarServerWsTopicRegistry, 'find' | 'resolveAccess'>,
    policy: Readonly<{ declarations: RallarServerWsTopicDeclarations; serverPeerId: string; }>
): boolean {
    if (!isALVolatileBestEffortPublication(message)) {
        return false;
    }
    const { declarations, serverPeerId } = policy;
    const definition = registry.find(message);
    return readALTargetGroupRef(message) !== undefined && !isALUnicastAddressedTo(message, serverPeerId) &&
        registry.resolveAccess(message).participation === 'members' &&
        resolveRallarServerWsTopicFanout(definition, declarations.defaultFanout) === 'live-only' &&
        definition?.validate === undefined && definition?.authorize === undefined &&
        !declarations.proxyRoutes.some((route) => matchesRallarServerWsSelector(route.from, message)) &&
        findUnsupportedDirectDeliverySetting(message, 'latest-wins') === undefined;
}
