import type { ALMessage } from '../../al-contracts/al-contract.ts';

/** What the WS server does with an admitted message's copy: deliver it live, store it in the outbox, or neither. */
export type RallarServerWsFanout = 'live-only' | 'outbox' | 'none';

/**
 * Who publishes and receives a topic's room publications: every member, only the holders of a publication grant, or
 * only the server's listed producers.
 */
export type RallarServerWsTopicParticipation = 'members' | 'granted' | 'server';

/** Where a topic's sends are addressed: in an application, in a room, or to the world. Only `room` binds a send. */
export type RallarServerWsTopicScope = 'app' | 'room' | 'world';

/** A topic id, a type id, or both; an absent field matches every value. */
export interface RallarServerWsSelector {
    readonly topicId?: string;
    readonly typeId?: string;
}

/** What a selector meets of a message: its route's topic id and its payload's type id. */
export interface RallarServerWsSelectableMessage {
    readonly route: Pick<ALMessage['route'], 'topicId'>;
    readonly payload: Pick<ALMessage['payload'], 'typeId'>;
}

/**
 * What the topic-policy rules read: the WS server's own live declarations, whose fanouts may be left to the defaults,
 * or the advertised `RallarServerWsTopicPolicy`.
 */
export namespace RallarServerWsTopicDeclarations {
    export interface Topic {
        readonly topicId: string;
        /** Absent: the declaration meets every type id on its topic. */
        readonly typeId?: string;
        readonly participation: RallarServerWsTopicParticipation;
        /** Absent: the declaration names none. A `room` topic's send names a room `GroupRef` on every carrier. */
        readonly scope?: RallarServerWsTopicScope;
        /** Absent: the declarations' `defaultFanout`. */
        readonly fanout?: RallarServerWsFanout;
        /**
         * The payload resource's UTF-8 byte limit, binding every carrier. Absent: the declaration names none, and the
         * declarations' own `maxPayloadBytes` binds it.
         */
        readonly maxPayloadBytes?: number;
        /**
         * Whether a page may send with `reliability: 'fast'` on the topic: straight to the recipients, once, with nothing
         * stored (D1425). Absent: it may not, and such a send is refused. A topic without a declaration allows it by a name
         * that starts with `room.fast.` or `app.fast.` (D1522).
         */
        readonly allowsFast?: boolean;
    }

    export interface ProxyRoute {
        readonly from: RallarServerWsSelector;
        /** Absent: the fanout of the topic the message meets. */
        readonly fanout?: RallarServerWsFanout;
        readonly suppressDefaultFanout?: boolean;
    }
}

export interface RallarServerWsTopicDeclarations {
    readonly defaultFanout: RallarServerWsFanout;
    readonly allowImplicitUserTopics: boolean;
    readonly topics: readonly RallarServerWsTopicDeclarations.Topic[];
    readonly proxyRoutes: readonly RallarServerWsTopicDeclarations.ProxyRoute[];
    /** The WS server's own payload limit: the UTF-8 byte limit of a carried topic whose declaration names none. */
    readonly maxPayloadBytes: number;
}

/**
 * The WS server's topic policy as plain data, with no callback or producer list: what a client reads to ask the
 * server's own topic-policy rules before it sends. It states the server's own payload limit, and each topic its
 * resolved fanout, any declared scope and limit, and whether it allows fast messages.
 */
export namespace RallarServerWsTopicPolicy {
    export interface Topic extends RallarServerWsTopicDeclarations.Topic {
        readonly fanout: RallarServerWsFanout;
    }

    export interface ProxyRoute extends RallarServerWsTopicDeclarations.ProxyRoute {
        readonly suppressDefaultFanout: boolean;
    }
}

export interface RallarServerWsTopicPolicy extends RallarServerWsTopicDeclarations {
    readonly topics: readonly RallarServerWsTopicPolicy.Topic[];
    readonly proxyRoutes: readonly RallarServerWsTopicPolicy.ProxyRoute[];
}

export const RALLAR_SERVER_WS_TOPIC_PARTICIPATIONS: readonly RallarServerWsTopicParticipation[] = [
    'members',
    'granted',
    'server'
];

export const RALLAR_SERVER_WS_FANOUTS: readonly RallarServerWsFanout[] = ['live-only', 'outbox', 'none'];

export const RALLAR_SERVER_WS_TOPIC_SCOPES: readonly RallarServerWsTopicScope[] = ['app', 'room', 'world'];
