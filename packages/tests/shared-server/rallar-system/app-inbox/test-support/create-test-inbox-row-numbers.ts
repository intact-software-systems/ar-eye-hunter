/**
 * The row numbers of one test's inbox, for a test that drives commands without AppInbox rows: each row takes the next
 * number when it is first named and keeps it, so a row named later holds a greater number and a retried command
 * keeps its own.
 */
export interface TestInboxRowNumbers {
    /** The number of the row a test names by `rowKey`. */
    assignRowNumber(rowKey: string): number;
    /**
     * The number of a new WebSocket ticket's issue row, which a connect consuming that ticket takes as its
     * generation's version. A ticket issued later holds a greater number, whenever its connect runs.
     */
    issueTicketGenerationVersion(): number;
}

export function createTestInboxRowNumbers(): TestInboxRowNumbers {
    const rowNumbers = new Map<string, number>();
    const assignRowNumber = (rowKey: string): number => {
        const rowNumber = rowNumbers.get(rowKey) ?? rowNumbers.size + 1;
        rowNumbers.set(rowKey, rowNumber);
        return rowNumber;
    };
    let issuedTickets = 0;
    return {
        assignRowNumber,
        issueTicketGenerationVersion: () => assignRowNumber(`ws-ticket-issue:${issuedTickets += 1}`)
    };
}
