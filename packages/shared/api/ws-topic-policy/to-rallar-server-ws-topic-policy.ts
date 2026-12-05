import type {
    RallarServerWsSelector,
    RallarServerWsTopicDeclarations,
    RallarServerWsTopicPolicy
} from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicFanout } from './resolve-rallar-server-ws-topic-fanout.ts';

/**
 * The declarations as the plain policy a client reads: each field the rules read and nothing else, so a declaration's
 * callbacks, producers and scope stay on the server. It states the server's own payload limit, which its router holds
 * finite, and each topic its resolved fanout and any declared limit; a declared limit that is not a finite number has
 * no JSON form and is left out, so the page binds the server's own limit for it.
 */
export function toRallarServerWsTopicPolicy(declarations: RallarServerWsTopicDeclarations): RallarServerWsTopicPolicy {
    return {
        defaultFanout: declarations.defaultFanout,
        allowImplicitUserTopics: declarations.allowImplicitUserTopics,
        topics: declarations.topics.map((topic) => ({
            topicId: topic.topicId,
            ...(topic.typeId === undefined ? {} : { typeId: topic.typeId }),
            participation: topic.participation,
            fanout: resolveRallarServerWsTopicFanout(topic, declarations.defaultFanout),
            ...(topic.maxPayloadBytes !== undefined && Number.isFinite(topic.maxPayloadBytes)
                ? { maxPayloadBytes: topic.maxPayloadBytes }
                : {})
        })),
        proxyRoutes: declarations.proxyRoutes.map((route) => ({
            from: toSelector(route.from),
            ...(route.fanout === undefined ? {} : { fanout: route.fanout }),
            suppressDefaultFanout: route.suppressDefaultFanout ?? false
        })),
        maxPayloadBytes: declarations.maxPayloadBytes
    };
}

function toSelector(selector: RallarServerWsSelector): RallarServerWsSelector {
    return {
        ...(selector.topicId === undefined ? {} : { topicId: selector.topicId }),
        ...(selector.typeId === undefined ? {} : { typeId: selector.typeId })
    };
}
