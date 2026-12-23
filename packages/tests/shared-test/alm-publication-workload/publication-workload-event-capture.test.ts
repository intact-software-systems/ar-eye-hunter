import { describe, expect, it } from 'vitest';

import { decodePublicationWorkloadAgentRuns } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/decode-publication-workload-agent-runs.ts';
import { validatePublicationWorkloadEventCapture } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/validate-publication-workload-event-capture.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { EXACT_RUN, toVerdictInput } from './publication-workload-run-evidence.ts';

/** The page of agent-2 logs its connect and its 60 frames: 61 events. */
const AGENT_2_ROW = 5;
const { rooms, evidence } = toVerdictInput(EXACT_RUN);

/** The capture's issues when agent-2's rows of the two journals are read with a text of them replaced. */
function computeIssues(
    change: { readonly results?: readonly [string, string]; readonly event?: readonly [string, string]; readonly cut?: number; }
): readonly string[] {
    const ofAgent = (row: ApiJsonValue) => JSON.stringify(row).includes('"agentId":"agent-2"');
    const agentRows = evidence.eventRows.filter(ofAgent);
    const resultRows = evidence.resultRows.map((row) => ofAgent(row) ? toReplaced(row, change.results) : row);
    return validatePublicationWorkloadEventCapture(
        rooms,
        decodePublicationWorkloadAgentRuns({ ...evidence, resultRows }).foldRight((runs) => runs) ?? [],
        [
            ...evidence.eventRows.filter((row) => !ofAgent(row)),
            ...agentRows.map((row, index) => index === AGENT_2_ROW ? toReplaced(row, change.event) : row)
                .filter((_, index) => index !== change.cut)
        ]
    );
}

function toReplaced(row: ApiJsonValue, replacement: readonly [string, string] | undefined): ApiJsonValue {
    const text = JSON.stringify(row);
    if (replacement === undefined) {
        return row;
    }
    if (!text.includes(replacement[0])) {
        throw new Error(`The row holds no ${replacement[0]}.`);
    }
    return JSON.parse(text.replace(replacement[0], () => replacement[1]));
}

const NOT_KEPT = 'the page of agent-2 kept no full event history with nothing evicted';
const NOT_CONTINUOUS = 'the event capture of agent-2 is not continuous from its start';
const toLacking = (missing: number, total = 61) => `events.jsonl lacks ${missing} of the ${total} events the page of agent-2 logged`;

describe('publication workload event capture', () => {
    it('takes the journal whole as it stands', () => {
        expect(computeIssues({})).toEqual([]);
    });

    it('refuses a page that ran no recipe of the point', () => {
        const agentRuns = decodePublicationWorkloadAgentRuns(evidence).foldRight((runs) => runs) ?? [];
        expect(validatePublicationWorkloadEventCapture([], agentRuns.slice(0, 1), evidence.eventRows))
            .toEqual([`agent-1 ran no recipe of the point: it ran ${agentRuns[0].recipeId}`]);
    });

    it.each(
        [
            ['a recipe that ran on no full history', ['"eventHistory":{"mode":"full"}', '"eventHistory":{"mode":"bounded"}'], NOT_KEPT],
            ['a page that kept no full history', ['"policy":{"mode":"full"}', '"policy":{"mode":"bounded"}'], NOT_KEPT],
            ['a page that evicted an event', ['"evictedEvents":0', '"evictedEvents":1'], NOT_KEPT],
            ['a capture with a gap', ['"status":"continuous"', '"status":"interrupted"'], NOT_CONTINUOUS],
            ['a capture that began in another runtime', ['"start":{"runtimeId":"runtime-agent-2"', '"start":{"runtimeId":"runtime-other"'], NOT_CONTINUOUS]
        ] as const
    )('refuses %s', (_, results, issue) => {
        expect(computeIssues({ results })).toEqual([issue]);
    });

    it.each(
        [
            ['another runtime', ['"runtimeId":"runtime-agent-2"', '"runtimeId":"runtime-other"']],
            ['another generation', ['"generation":1', '"generation":2']],
            ['another agent', ['"agentId":"agent-2"', '"agentId":"agent-3"']],
            ['a place past the page\'s last', [`"ordinal":${AGENT_2_ROW + 1}`, '"ordinal":99']]
        ] as const
    )('counts no event of %s as one the page logged', (_, event) => {
        expect(computeIssues({ event })).toEqual([toLacking(1)]);
    });

    const START = '"generation":1,"ordinal":1}';

    it('asks for no event before the capture began, and for every one from it', () => {
        const results = [START, '"generation":1,"ordinal":3}'] as const;
        expect(computeIssues({ results, cut: 1 })).toEqual([]);
        expect(computeIssues({ results, cut: 2 })).toEqual([toLacking(1, 59)]);
    });

    it('asks for a generation\'s first event where the capture began in an earlier one', () => {
        expect(computeIssues({ results: [START, '"generation":0,"ordinal":3}'], cut: 0 })).toEqual([toLacking(1)]);
    });
});
