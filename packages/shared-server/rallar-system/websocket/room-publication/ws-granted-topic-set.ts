import { isNamedGrantedRallarWsTopicId } from '@shared/api/ws-topic-policy/is-named-granted-rallar-ws-topic-id.ts';

/**
 * The granted topic ids: each one a definition declares `participation: 'granted'`, and each one granted by its name,
 * which no definition has to name (D1515). Built at the composition root before the router and the target resolver: the
 * router's `define` adds to it, its `remove` deletes a topic id no granted definition names any more, and the resolver
 * refuses to resolve its topics.
 */
export class WsGrantedTopicSet {
    private readonly declaredTopicIds = new Set<string>();

    add(topicId: string): void {
        this.declaredTopicIds.add(topicId);
    }

    delete(topicId: string): void {
        this.declaredTopicIds.delete(topicId);
    }

    has(topicId: string): boolean {
        return isNamedGrantedRallarWsTopicId(topicId) || this.declaredTopicIds.has(topicId);
    }
}
