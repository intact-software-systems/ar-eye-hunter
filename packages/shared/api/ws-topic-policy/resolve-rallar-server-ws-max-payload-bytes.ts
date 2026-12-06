import { isRallarServerWsCarriedTopic } from './is-rallar-server-ws-carried-topic.ts';
import type {
    RallarServerWsSelectableMessage,
    RallarServerWsTopicDeclarations
} from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from './resolve-rallar-server-ws-topic-declaration.ts';

/**
 * The payload resource's UTF-8 byte limit the message is held to: the limit of the declaration it meets, else the WS
 * server's own limit on a topic it carries, else none (`Infinity`): a topic the server does not carry is a peer-only
 * topic, which its own limit never binds. Only the topic id and type id are read, so a sender can ask before it builds
 * the message.
 */
export function resolveRallarServerWsMaxPayloadBytes(
    declarations: Pick<RallarServerWsTopicDeclarations, 'topics' | 'allowImplicitUserTopics' | 'maxPayloadBytes'>,
    message: RallarServerWsSelectableMessage
): number {
    return resolveRallarServerWsTopicDeclaration(declarations.topics, message)?.maxPayloadBytes ??
        (isRallarServerWsCarriedTopic(declarations, message) ? declarations.maxPayloadBytes : Infinity);
}
