import { Either } from '../../resilience/Either.ts';
import { isApiJsonObject, type ApiJsonValue } from '../api-json-value.ts';
import { isRallarServerWsPayloadLimit } from './is-rallar-server-ws-payload-limit.ts';
import {
    RALLAR_SERVER_WS_FANOUTS,
    RALLAR_SERVER_WS_TOPIC_PARTICIPATIONS,
    RALLAR_SERVER_WS_TOPIC_SCOPES,
    type RallarServerWsFanout,
    type RallarServerWsSelector,
    type RallarServerWsTopicPolicy
} from './rallar-server-ws-topic-policy.ts';

/** The advertised policy rebuilt field by field: a field the policy does not state is left out, never carried. */
export function decodeRallarServerWsTopicPolicy(value: ApiJsonValue): Either<string, RallarServerWsTopicPolicy> {
    if (
        !isApiJsonObject(value) || !isFanout(value.defaultFanout) ||
        typeof value.allowImplicitUserTopics !== 'boolean' || !isRallarServerWsPayloadLimit(value.maxPayloadBytes)
    ) {
        return Either.ofLeft(
            'The WS topic policy states no defaultFanout, allowImplicitUserTopics or maxPayloadBytes.'
        );
    }
    const topics = decodeEach(value.topics, decodeTopic);
    const proxyRoutes = decodeEach(value.proxyRoutes, decodeProxyRoute);
    if (topics === undefined) {
        return Either.ofLeft(
            'The WS topic policy states a topic without a topic id, a participation or a fanout, or with an invalid scope, payload limit or allowsFast.'
        );
    }
    if (proxyRoutes === undefined) {
        return Either.ofLeft('The WS topic policy states a proxy route without a selector or suppressDefaultFanout.');
    }
    return Either.ofRight({
        defaultFanout: value.defaultFanout,
        allowImplicitUserTopics: value.allowImplicitUserTopics,
        topics,
        proxyRoutes,
        maxPayloadBytes: value.maxPayloadBytes
    });
}

function decodeEach<T>(values: ApiJsonValue, decode: (value: ApiJsonValue) => T | undefined): T[] | undefined {
    const decoded = Array.isArray(values) ? values.map(decode) : [undefined];
    return decoded.every((item): item is T => item !== undefined) ? decoded : undefined;
}

function decodeTopic(value: ApiJsonValue): RallarServerWsTopicPolicy.Topic | undefined {
    const selector = decodeSelector(value);
    return isApiJsonObject(value) && !!selector?.topicId &&
            isOneOf(RALLAR_SERVER_WS_TOPIC_PARTICIPATIONS, value.participation) && isFanout(value.fanout) &&
            (value.scope === undefined || isOneOf(RALLAR_SERVER_WS_TOPIC_SCOPES, value.scope)) &&
            (value.maxPayloadBytes === undefined || isRallarServerWsPayloadLimit(value.maxPayloadBytes)) &&
            (value.allowsFast === undefined || typeof value.allowsFast === 'boolean')
        ? {
            ...selector,
            topicId: selector.topicId,
            participation: value.participation,
            ...(value.scope === undefined ? {} : { scope: value.scope }),
            fanout: value.fanout,
            ...(value.maxPayloadBytes === undefined ? {} : { maxPayloadBytes: value.maxPayloadBytes }),
            ...(value.allowsFast === undefined ? {} : { allowsFast: value.allowsFast })
        }
        : undefined;
}

function decodeProxyRoute(value: ApiJsonValue): RallarServerWsTopicPolicy.ProxyRoute | undefined {
    const from = isApiJsonObject(value) ? decodeSelector(value.from) : undefined;
    return isApiJsonObject(value) && !!(from?.topicId || from?.typeId) &&
            (value.fanout === undefined || isFanout(value.fanout)) &&
            typeof value.suppressDefaultFanout === 'boolean'
        ? {
            from,
            ...(value.fanout === undefined ? {} : { fanout: value.fanout }),
            suppressDefaultFanout: value.suppressDefaultFanout
        }
        : undefined;
}

/**
 * A present selector field is a string, empty or not, as the server accepts it: an empty one matches no message. The
 * server's own check refuses a selector with no non-empty field, and so does a proxy route here.
 */
function decodeSelector(value: ApiJsonValue): RallarServerWsSelector | undefined {
    if (!isApiJsonObject(value) || !isOptionalId(value.topicId) || !isOptionalId(value.typeId)) {
        return undefined;
    }
    return {
        ...(value.topicId === undefined ? {} : { topicId: value.topicId }),
        ...(value.typeId === undefined ? {} : { typeId: value.typeId })
    };
}

function isOptionalId(value: ApiJsonValue | undefined): value is string | undefined {
    return value === undefined || typeof value === 'string';
}

function isFanout(value: ApiJsonValue | undefined): value is RallarServerWsFanout {
    return isOneOf(RALLAR_SERVER_WS_FANOUTS, value);
}

function isOneOf<T extends string>(values: readonly T[], value: ApiJsonValue | undefined): value is T {
    return values.some((candidate) => candidate === value);
}
