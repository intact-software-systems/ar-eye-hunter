import type {
    ClientMutationCommand,
    ClientMutationRead
} from '@shared-server/rallar-system/client-state/mutation/client-mutation-contracts.ts';

/**
 * Numbers commands as the inbox numbers their rows, for a test that drives a client mutation without an AppInbox row:
 * a command first seen later holds a greater number, and a retried command keeps its number.
 */
export function createTestInboxRowNumbers(): (commandId: string) => number {
    const rowNumbers = new Map<string, number>();
    return (commandId) => {
        const rowNumber = rowNumbers.get(commandId) ?? rowNumbers.size + 1;
        rowNumbers.set(commandId, rowNumber);
        return rowNumber;
    };
}

/** One numbering for a test file whose commands share no driver. */
export const readTestInboxRowNumber = createTestInboxRowNumbers();

const rowNumbersByStore = new WeakMap<object, (commandId: string) => number>();

/** The one numbering of a store: every driver a test builds over that store numbers its commands on the same scale. */
export function resolveTestInboxRowNumbers(store: object): (commandId: string) => number {
    const rowNumbers = rowNumbersByStore.get(store) ?? createTestInboxRowNumbers();
    rowNumbersByStore.set(store, rowNumbers);
    return rowNumbers;
}

/**
 * Gives a ticketless test's authorised WebSocket connect the ticket version its read would have carried: the number
 * of a ticket issued where the test built the command.
 */
export function withTestTicketGenerationVersion(
    command: ClientMutationCommand,
    read: ClientMutationRead
): ClientMutationRead {
    return command.operation === 'connectAuthorisedWsSession'
        ? { ...read, ticketGenerationVersion: command.facts.inboxRowNumber }
        : read;
}
