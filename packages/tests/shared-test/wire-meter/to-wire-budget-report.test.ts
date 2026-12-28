import { expect, it } from 'vitest';

import { toWireBudgetReport } from '@shared-test/wire-meter/to-wire-budget-report.ts';

it('names the verdict, the limit and every run, and gives a run without a figure its reason', () => {
    const report = toWireBudgetReport([{
        budget: {
            subject: 'What a guest receives for each move',
            ruling: 'RW0',
            workload: 'game',
            role: 'guest',
            messageTopicId: 'game.move',
            maximumBytesPerMessage: 100,
            plausibleMessagesPerSecond: { minimum: 8, maximum: 15 }
        },
        outcome: 'exceeded',
        runs: [
            {
                run: 1,
                outcome: 'exceeded',
                wireBytesPerMessage: 100.06,
                plainBytesPerMessage: 512.4,
                messagesPerSecond: 10.25
            },
            { run: 2, outcome: 'not-measured', reason: 'The run failed.' }
        ]
    }]);

    expect(report).toContain('## EXCEEDED: What a guest receives for each move');
    expect(report).toContain('At most 100 B on the wire in every run (RW0).');
    expect(report).toContain(
        '- Run 1: exceeded, 100.1 B on the wire, 512 B before compression, 10.3 messages a second'
    );
    expect(report).toContain('- Run 2: NOT MEASURED. The run failed.');
});
