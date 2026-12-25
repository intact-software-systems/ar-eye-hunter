import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type {
    WsServerResolvedRecipient,
    WsServerTargetResolver
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { resolveWsClientTargetRecipients } from './resolve-ws-client-target.ts';
import { resolveWsFixedTopologyTargetRecipients } from './resolve-ws-fixed-topology-target-recipients.ts';
import { resolveWsGroupTargetRecipients } from './resolve-ws-group-target.ts';
import { resolveWsPrincipalSessionRecipients } from './resolve-ws-principal-session-recipients.ts';
import type { WsServerTargetResolutionOptions } from './ws-server-target-resolution-options.ts';

interface ResolveBroadcastRecipientsInput {
    readonly scope: 'room' | 'world' | 'all' | 'principal';
    readonly message: ALMessage;
    readonly webSocketServer: JsonWebSocketServer;
    readonly options: WsServerTargetResolutionOptions;
}

/** A granted topic's message is never resolved from its targets, on any branch: only its frozen audience is sent to. */
export function createWsServerTargetResolver(
    webSocketServer: JsonWebSocketServer,
    options: WsServerTargetResolutionOptions
): WsServerTargetResolver {
    const requiresFrozenAudience = (message: ALMessage) => options.grantedTopics.has(message.route.topicId);
    return {
        resolvePeerRecipients: (peerId, message) =>
            requiresFrozenAudience(message) || !webSocketServer.connections.get(peerId)?.isOpen
                ? []
                : [{ peerId, connectionId: peerId }],
        resolveGroupRecipients: (groupId, message) =>
            requiresFrozenAudience(message)
                ? []
                : resolveWsGroupTargetRecipients({ groupId, message, webSocketServer, options }),
        resolveBroadcastRecipients: (scope, message) =>
            requiresFrozenAudience(message)
                ? []
                : resolveBroadcastRecipients({ scope, message, webSocketServer, options }),
        resolvePeerIdForConnection: (connectionId) => connectionId,
        requiresFrozenAudience
    };
}

function resolvePrincipalBroadcastRecipients(
    { message, webSocketServer, options }: ResolveBroadcastRecipientsInput
): readonly WsServerResolvedRecipient[] {
    const principalRef = message.targets?.mode === 'broadcast' ? message.targets.principalRef : undefined;
    return principalRef === undefined
        ? []
        : resolveWsPrincipalSessionRecipients({ principalRef, message, webSocketServer, options });
}

function resolveBroadcastRecipients(input: ResolveBroadcastRecipientsInput): readonly WsServerResolvedRecipient[] {
    const { scope, message, webSocketServer, options } = input;
    const fixedRecipients = resolveWsFixedTopologyTargetRecipients(webSocketServer, message);
    if (fixedRecipients !== undefined) {
        return fixedRecipients;
    }
    const groupRef = readALTargetGroupRef(message);
    if (scope === 'room' || groupRef !== undefined) {
        return resolveWsGroupTargetRecipients({
            groupId: groupRef?.groupId ?? message.route.contextId,
            message,
            webSocketServer,
            options
        });
    }
    const clientRecipients = resolveWsClientTargetRecipients({ message, webSocketServer, options });
    if (scope === 'principal') {
        return clientRecipients ?? resolvePrincipalBroadcastRecipients(input);
    }
    return clientRecipients ?? [...webSocketServer.connections.values()]
        .filter((context) => context.isOpen)
        .map((context) => ({ peerId: context.id, connectionId: context.id }));
}
