import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALMessageEffectiveExpireAtMs } from '@shared/al-contracts/expiry/resolve-al-message-expire-at-ms.ts';
import { assertValidRallarWsUserTopicId, isReservedRallarWsTopicId } from '@shared/api/rallar-validation.ts';
import { isNamedGrantedRallarWsTopicId } from '@shared/api/ws-topic-policy/is-named-granted-rallar-ws-topic-id.ts';
import {
    isRallarServerWsDeclaredGrantedTopic,
    isRallarServerWsGrantedTopic
} from '@shared/api/ws-topic-policy/is-rallar-server-ws-granted-topic.ts';
import { isRallarServerWsPayloadLimit } from '@shared/api/ws-topic-policy/is-rallar-server-ws-payload-limit.ts';
import { matchesRallarServerWsSelector } from '@shared/api/ws-topic-policy/matches-rallar-server-ws-selector.ts';
import type {
    RallarServerWsFanout,
    RallarServerWsSelector,
    RallarServerWsTopicDeclarations
} from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { resolveRallarServerWsTopicDeclaration } from '@shared/api/ws-topic-policy/resolve-rallar-server-ws-topic-declaration.ts';
import { resolveRallarServerWsTopicFanout } from '@shared/api/ws-topic-policy/resolve-rallar-server-ws-topic-fanout.ts';
import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';
import type { WsGrantedTopicSet } from '../room-publication/ws-granted-topic-set.ts';
import { assertRallarServerWsFastTopic, meetsRallarServerWsProxyRoute } from './assert-rallar-server-ws-fast-topic.ts';
import type {
    RallarServerWsListener,
    RallarServerWsMessage,
    RallarServerWsMessageContext,
    RallarServerWsPayload,
    RallarServerWsProxyRule,
    RallarServerWsPublishResult,
    RallarServerWsTopicAccess,
    RallarServerWsTopicDefinition
} from './rallar-server-ws-router-contracts.ts';

interface RegisteredListener {
    readonly selector: RallarServerWsSelector;
    readonly listener: RallarServerWsListener<JsonWireValue>;
}

export interface DispatchRallarServerWsProxyRulesInput {
    readonly message: RallarServerWsMessage<JsonWireValue>;
    readonly context: RallarServerWsMessageContext;
    readonly topicFanout: RallarServerWsFanout;
    readonly publish: (
        message: ALMessage,
        fanout: RallarServerWsFanout
    ) => Promise<RallarServerWsPublishResult>;
}

export namespace RallarServerWsTopicRegistry {
    export interface Options {
        readonly grantedTopics: WsGrantedTopicSet;
        /** The fan-out of a topic whose definition names none. */
        readonly defaultFanout: RallarServerWsFanout;
    }
}

export class RallarServerWsTopicRegistry {
    private readonly definitions: RallarServerWsTopicDefinition<JsonWireValue>[] = [];
    private readonly listeners = new Map<string, RegisteredListener>();
    private readonly proxyRules = new Map<string, RallarServerWsProxyRule<JsonWireValue>>();
    /** The map's rules in order, changed with it, so the declarations read once stay current. */
    private readonly proxyRuleList: RallarServerWsProxyRule<JsonWireValue>[] = [];
    private readonly options: RallarServerWsTopicRegistry.Options;

    constructor(options: RallarServerWsTopicRegistry.Options) {
        this.options = options;
    }

    define<T extends RallarServerWsPayload>(
        definition: RallarServerWsTopicDefinition<T>
    ): void {
        this.assertDefinable(definition);
        if (definition.participation === 'granted') {
            this.options.grantedTopics.add(definition.topicId);
        }
        const authorize = definition.authorize;
        this.definitions.push({
            ...definition,
            authorize: authorize
                ? (message, context) => authorize(toTypedMessage(message), context)
                : undefined
        });
    }

    remove(selector: RallarServerWsSelector): boolean {
        const index = this.definitions.findIndex((definition) =>
            matchesRallarServerWsSelector(selector, {
                route: { topicId: definition.topicId },
                payload: { typeId: definition.typeId ?? '' }
            })
        );
        if (index < 0) {
            return false;
        }
        const [removed] = this.definitions.splice(index, 1);
        if (!isRallarServerWsDeclaredGrantedTopic(this.definitions, removed.topicId)) {
            this.options.grantedTopics.delete(removed.topicId);
        }
        return true;
    }

    subscribe<T extends RallarServerWsPayload>(
        selector: RallarServerWsSelector,
        listener: RallarServerWsListener<T>
    ): () => boolean {
        assertSelector(selector);
        const id = `listener:${crypto.randomUUID()}`;
        this.listeners.set(id, {
            selector,
            listener: (message, context) => listener(toTypedMessage(message), context)
        });
        return () => this.listeners.delete(id);
    }

    addProxy<T extends RallarServerWsPayload>(rule: RallarServerWsProxyRule<T>): () => boolean {
        assertSelector(rule.from);
        const fastTopic = this.definitions.find((definition) =>
            definition.allowsFast === true && meetsRallarServerWsProxyRoute(definition, rule)
        );
        if (fastTopic !== undefined) {
            throw new Error(
                `Rallar WS proxy rule meets a topic that allows fast messages: ${toSelectorKey(fastTopic)}`
            );
        }
        const id = rule.id ?? `proxy:${crypto.randomUUID()}`;
        if (this.proxyRules.has(id)) {
            throw new Error(`Rallar WS proxy rule already exists: ${id}`);
        }
        const authorize = rule.authorize;
        const transform = rule.transform;
        const targets = rule.targets;
        const registered: RallarServerWsProxyRule<JsonWireValue> = {
            ...rule,
            authorize: authorize
                ? (message, context) => authorize(toTypedMessage(message), context)
                : undefined,
            transform: transform
                ? (message, context) => transform(toTypedMessage(message), context)
                : undefined,
            targets: targets
                ? (message, context) => targets(toTypedMessage(message), context)
                : undefined
        };
        this.proxyRules.set(id, registered);
        this.proxyRuleList.push(registered);
        return () => this.deleteProxyRule(id);
    }

    find(message: ALMessage): RallarServerWsTopicDefinition<JsonWireValue> | undefined {
        return resolveRallarServerWsTopicDeclaration(this.definitions, message);
    }

    /** The declared topics, changed in place: a view read once stays current. */
    get topics(): RallarServerWsTopicDeclarations['topics'] {
        return this.definitions;
    }

    /** The proxy rules as routes, changed in place: a view read once stays current. */
    get proxyRoutes(): RallarServerWsTopicDeclarations['proxyRoutes'] {
        return this.proxyRuleList;
    }

    /**
     * Who the message's topic reaches: its definition's access, else `granted` on a granted topic id and `members` on
     * any other. A topic granted by its name alone, and a type its granted definitions do not name, list no producer,
     * so the server publishes nothing on it.
     */
    resolveAccess(message: ALMessage): RallarServerWsTopicAccess {
        const definition = this.find(message);
        if (definition) {
            return toRallarServerWsTopicAccess(definition);
        }
        return isRallarServerWsGrantedTopic(this.definitions, message.route.topicId)
            ? { participation: 'granted', serverProducerIds: [] }
            : { participation: 'members' };
    }

    hasListener(message: ALMessage): boolean {
        return [...this.listeners.values()].some(({ selector }) => matchesRallarServerWsSelector(selector, message));
    }

    async notifyListeners(
        message: RallarServerWsMessage<JsonWireValue>,
        context: RallarServerWsMessageContext
    ): Promise<void> {
        for (const registered of this.listeners.values()) {
            if (!matchesRallarServerWsSelector(registered.selector, message.raw)) {
                continue;
            }
            this.requireDeliveryTime(message.raw);
            await registered.listener(message, context);
        }
    }

    async dispatchProxyRules(
        input: DispatchRallarServerWsProxyRulesInput
    ): Promise<boolean> {
        let suppressDefaultFanout = false;
        for (const rule of this.proxyRules.values()) {
            if (!matchesRallarServerWsSelector(rule.from, input.message.raw)) {
                continue;
            }
            this.requireDeliveryTime(input.message.raw);
            suppressDefaultFanout = await this.dispatchProxyRule(rule, input, suppressDefaultFanout);
        }
        return suppressDefaultFanout;
    }

    private async dispatchProxyRule(
        rule: RallarServerWsProxyRule<JsonWireValue>,
        input: DispatchRallarServerWsProxyRulesInput,
        suppressDefaultFanout: boolean
    ): Promise<boolean> {
        if (rule.authorize && !await rule.authorize(input.message, input.context)) {
            return suppressDefaultFanout;
        }
        this.requireDeliveryTime(input.message.raw);
        const transformed = rule.transform
            ? await rule.transform(input.message, input.context)
            : input.message.raw;
        this.requireDeliveryTime(input.message.raw);
        const targets = rule.targets
            ? await rule.targets(input.message, input.context)
            : transformed.targets;
        if (!targets) {
            return suppressDefaultFanout;
        }
        this.requireDeliveryTime(input.message.raw);
        await input.publish(
            { ...transformed, targets },
            resolveRallarServerWsTopicFanout(rule, input.topicFanout)
        );
        return suppressDefaultFanout || (rule.suppressDefaultFanout ?? false);
    }

    /**
     * Grants are per exact room topic, so a granted topic is room-scoped and its topic id has one participation, which
     * an id granted by its name has from that name. A server topic is a reserved live room topic, so no client ingress
     * ever reaches it and no outbox stores it. A declared payload limit is advertised, so it needs a JSON form a page
     * decodes and binds as the server does.
     */
    private assertDefinable<T extends RallarServerWsPayload>(definition: RallarServerWsTopicDefinition<T>): void {
        if (definition.participation === 'server') {
            if (
                !isReservedRallarWsTopicId(definition.topicId) || definition.scope !== 'room' ||
                definition.fanout !== 'live-only'
            ) {
                throw new Error(
                    `Server Rallar WS topic must be a reserved live room topic: ${toSelectorKey(definition)}`
                );
            }
        }
        else {
            assertValidRallarWsUserTopicId(definition.topicId, '$.topicId');
        }
        if (isNamedGrantedRallarWsTopicId(definition.topicId) && definition.participation !== 'granted') {
            throw new Error(`Rallar WS topic is granted by its name: ${toSelectorKey(definition)}`);
        }
        if (definition.participation === 'granted' && definition.scope !== 'room') {
            throw new Error(`Granted Rallar WS topic must be scoped to a room: ${toSelectorKey(definition)}`);
        }
        if (definition.maxPayloadBytes !== undefined && !isRallarServerWsPayloadLimit(definition.maxPayloadBytes)) {
            throw new Error(
                `Rallar WS topic maxPayloadBytes must be a finite number of bytes at or above 0: ${
                    toSelectorKey(definition)
                }`
            );
        }
        assertRallarServerWsFastTopic(definition, { ...this.options, proxyRoutes: this.proxyRuleList });
        const registered = this.definitions.filter((candidate) => candidate.topicId === definition.topicId);
        if (registered.some((candidate) => candidate.typeId === definition.typeId)) {
            throw new Error(`Rallar WS topic already defined: ${toSelectorKey(definition)}`);
        }
        if (registered.some((candidate) => candidate.participation !== definition.participation)) {
            throw new Error(`Rallar WS topic ${definition.topicId} has one participation`);
        }
    }

    private deleteProxyRule(id: string): boolean {
        const index = this.proxyRuleList.findIndex((rule) => rule === this.proxyRules.get(id));
        if (index >= 0) {
            this.proxyRuleList.splice(index, 1);
        }
        return this.proxyRules.delete(id);
    }

    private requireDeliveryTime(message: ALMessage): void {
        const expiresAtMs = resolveALMessageEffectiveExpireAtMs(message);
        if (expiresAtMs !== undefined && expiresAtMs <= Date.now()) {
            throw new NonRetryableException('Inbound message expired before its next application action');
        }
    }
}

export function toRallarServerWsTopicAccess(
    definition: RallarServerWsTopicAccess
): RallarServerWsTopicAccess {
    return definition.participation === 'members'
        ? { participation: 'members' }
        : { participation: definition.participation, serverProducerIds: [...definition.serverProducerIds] };
}

function toTypedMessage<T extends RallarServerWsPayload>(
    message: RallarServerWsMessage<JsonWireValue>
): RallarServerWsMessage<T> {
    return {
        ...message,
        payload: message.payload as T
    };
}

function assertSelector(selector: RallarServerWsSelector): void {
    if (!selector.topicId && !selector.typeId) {
        throw new Error('Rallar WS selector requires topicId or typeId.');
    }
}

function toSelectorKey(selector: RallarServerWsSelector): string {
    return `${selector.topicId ?? '*'}/${selector.typeId ?? '*'}`;
}
