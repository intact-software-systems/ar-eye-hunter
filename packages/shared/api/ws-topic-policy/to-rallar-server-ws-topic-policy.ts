import type {
    RallarServerWsSelector,
    RallarServerWsTopicDeclarations,
    RallarServerWsTopicPolicy
} from './rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicFanout } from './resolve-rallar-server-ws-topic-fanout.ts';

/**
 * The declarations as the plain policy a client reads: each field the rules read and nothing else, so a declaration's
 * callbacks and producers stay on the server. It states the server's own payload limit, and each topic its resolved
 * fanout, any declared scope and limit, and whether it allows fast messages.
 */
export function toRallarServerWsTopicPolicy(declarations: RallarServerWsTopicDeclarations): RallarServerWsTopicPolicy {
    return {
        defaultFanout: declarations.defaultFanout,
        allowImplicitUserTopics: declarations.allowImplicitUserTopics,
        topics: declarations.topics.map((topic) => ({
            topicId: topic.topicId,
            ...(topic.typeId === undefined ? {} : { typeId: topic.typeId }),
            participation: topic.participation,
            ...(topic.scope === undefined ? {} : { scope: topic.scope }),
            fanout: resolveRallarServerWsTopicFanout(topic, declarations.defaultFanout),
            ...(topic.maxPayloadBytes === undefined ? {} : { maxPayloadBytes: topic.maxPayloadBytes }),
            ...(topic.allowsFast === undefined ? {} : { allowsFast: topic.allowsFast })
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
