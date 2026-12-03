import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { RallarServerWsSelector } from './rallar-server-ws-topic-policy.ts';

/** Whether the message's topic id and type id meet the selector; a field the selector leaves out meets every value. */
export function matchesRallarServerWsSelector(
    selector: RallarServerWsSelector,
    message: Readonly<{
        route: Pick<ALMessage['route'], 'topicId'>;
        payload: Pick<ALMessage['payload'], 'typeId'>;
    }>
): boolean {
    return (selector.topicId === undefined || selector.topicId === message.route.topicId) &&
        (selector.typeId === undefined || selector.typeId === message.payload.typeId);
}
