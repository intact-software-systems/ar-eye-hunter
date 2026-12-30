import type { ALMessage } from '../al-contract.ts';

/** Whether its sender asked for the direct delivery that stores nothing and tries once (D1425). */
export function isALFastMessage(message: Pick<ALMessage, 'delivery'>): boolean {
    return message.delivery?.reliability === 'fast';
}
