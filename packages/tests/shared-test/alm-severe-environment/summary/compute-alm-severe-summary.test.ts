import { describe, expect, it } from 'vitest';

import {
    computeAlmSevereSummary,
    type AlmSevereAskedRuns,
    type AlmSevereSummary,
    type AlmSevereSummarySideInput
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/summary/compute-alm-severe-summary.ts';
import { toAlmSevereSummaryMarkdown } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/summary/to-alm-severe-summary-markdown.ts';
import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';

import { toRefusedFile, toRunFile } from './alm-severe-summary-file-fixture.ts';

const POOR_WS: AlmSevereAskedRuns = { condition: 'poor', carrier: 'ws', runs: 5 };

function toSide(
    files: readonly ApiJsonObject[],
    { side = '', asked = [POOR_WS] }: Partial<AlmSevereSummarySideInput> = {}
): AlmSevereSummarySideInput {
    return { side, asked, files: files.map((content, index) => ({ path: `/runs/${index}.json`, content })) };
}

function computeRight(...sides: readonly AlmSevereSummarySideInput[]): AlmSevereSummary {
    return computeAlmSevereSummary(sides).fold((issues) => {
        throw new Error(issues.join('\n'));
    }, (summary) => summary);
}

function toOnlineRun(runId: string, seed: number, untilOnline: ApiJsonObject): ApiJsonObject {
    const untilNormal = { live: { kind: 'not-judged' }, command: { kind: 'not-judged' } };
    return toRunFile({ runId, seed, measures: { recovery: { untilOnline, untilNormal } } });
}

describe('the runs a summary joins', () => {
    it.each<readonly [string, Readonly<Record<string, ApiJsonValue>>]>([
        ['main commit', { build: { commit: 'commit-a', mainCommit: 'main-b', hasUncommittedChanges: false } }],
        ['branch commit', { build: { commit: 'commit-b', mainCommit: 'main-a', hasUncommittedChanges: false } }],
        ['uncommitted changes', { build: { commit: 'commit-a', mainCommit: 'main-a', hasUncommittedChanges: true } }],
        ['entry limit', { entryLimit: { maxRoundTripMs: 496 } }],
        ['server settings', { serverSettings: { SETTING: '2' } }],
        ['stream', { stream: { payloadBytes: 512 } }],
        ['API mode', { apiMode: 'pglite-memory' }],
        ['phase lengths', { phaseLengths: { settledMs: 30_000, badMs: 5000, recoveryMs: 60_000 } }],
        ['condition', { condition: { name: 'poor', badPhaseMs: { value: 1 } } }]
    ])('are refused for another %s, by name and with both values', (aspect, change) => {
        const { left } = computeAlmSevereSummary([toSide([toRunFile(), toRunFile({ runId: 'run-2', change })])]);

        expect(left).toEqual([expect.stringMatching(new RegExp(`^run-2 has another ${aspect} than run-1: .+, not .+`))]);
    });

    it('are refused with every difference at once, a refused run\'s too', () => {
        const { left } = computeAlmSevereSummary([toSide([
            toRunFile(),
            toRunFile({ runId: 'run-2', change: { apiMode: 'pglite-memory', entryLimit: { maxRoundTripMs: 1 } } }),
            toRefusedFile('run-3', { apiMode: 'pglite-memory' })
        ])]);

        expect(left?.map((issue) => issue.split(' than ')[0])).toEqual([
            'run-2 has another entry limit',
            'run-2 has another API mode',
            'run-3 has another API mode'
        ]);
    });

    it('take key order for no difference', () => {
        const serverSettings = { FIRST: '1', SECOND: '2' };
        const reordered = { SECOND: '2', FIRST: '1' };

        expect(
            computeRight(toSide([
                toRunFile({ change: { serverSettings } }),
                toRunFile({ runId: 'run-2', change: { serverSettings: reordered } })
            ])).sides[0].cells[0].runs.recorded
        ).toHaveLength(2);
    });

    it('may have a commit per side of a comparison on one main commit, and no other difference', () => {
        const ofCommitB = { build: { commit: 'commit-b', mainCommit: 'main-a', hasUncommittedChanges: false } };
        const before = toSide([toRunFile()], { side: 'before' });
        const summary = computeRight(before, toSide([toRunFile({ runId: 'run-2', change: ofCommitB })], { side: 'after' }));

        expect(summary.sides.map(({ side, commit }) => [side, commit])).toEqual([['before', 'commit-a'], ['after', 'commit-b']]);
        expect(
            computeAlmSevereSummary([
                before,
                toSide([toRunFile({ runId: 'run-2', change: { ...ofCommitB, apiMode: 'pglite-memory' } })], { side: 'after' })
            ]).left
        ).toEqual([expect.stringContaining('another API mode')]);
    });

    it('are refused where a file is given twice, is no run file, or lacks what a summary reads', () => {
        expect(computeAlmSevereSummary([toSide([toRunFile(), toRunFile()])]).left).toEqual(['run-1 is given more than once']);
        expect(computeAlmSevereSummary([toSide([{ some: 'json' }])]).left).toEqual([
            '/runs/0.json: it is no file of a severe-environment run'
        ]);
        const { measures: _, ...withoutMeasures } = toRunFile();
        expect(computeAlmSevereSummary([toSide([withoutMeasures])]).left).toEqual([expect.stringContaining('measures')]);
        expect(computeAlmSevereSummary([toSide([])]).left).toEqual(['no run file is given']);
    });
});

describe('the runs asked for', () => {
    it('are counted per cell by what they gave, and a refused one is named and in no figure', () => {
        const summary = computeRight(toSide([toRunFile(), toRefusedFile('run-2')], {
            asked: [POOR_WS, { condition: 'poor', carrier: 'rtc', runs: 2 }]
        }));

        expect(summary.sides[0].cells.map(({ carrier, runs }) => [carrier, runs])).toEqual([
            ['ws', {
                asked: 5,
                recorded: [{ runId: 'run-1', seed: 1 }],
                refused: [{ runId: 'run-2', seed: 1, issues: ['no first send', 'no last send'] }],
                withoutFile: 3
            }],
            ['rtc', { asked: 2, recorded: [], refused: [], withoutFile: 2 }]
        ]);
        expect(summary.sides[0].cells[0].figures.every(({ spread }) => spread.values.length === 1)).toBe(true);
    });

    it('are to be stated for every cell that has a file, once and as at least its files', () => {
        const rtc = toRunFile({ runId: 'run-2', change: { carrier: 'rtc' } });

        expect(computeAlmSevereSummary([toSide([toRunFile(), rtc], { asked: [POOR_WS, POOR_WS] })]).left).toEqual([
            'how many runs of poor/rtc were asked for is not stated',
            'how many runs of poor/ws were asked for is stated twice'
        ]);
        expect(computeAlmSevereSummary([toSide([toRunFile(), toRefusedFile('run-2')], { asked: [{ ...POOR_WS, runs: 1 }] })]).left)
            .toEqual(['poor/ws has 2 files, more than the 1 runs asked for']);
    });
});

describe('the lane\'s cells of the runs', () => {
    const toCells = (receipts: ApiJsonObject, ordering: ApiJsonObject) => ({
        cells: [
            { scenarioKey: 'missing-recipient-retry', outcome: receipts },
            { scenarioKey: 'edge-order-stream', outcome: ordering }
        ]
    });
    const FAILED = { kind: 'failed', reasons: ['receiver: 7 of 8 arrived', 'sender: cancelled'] };
    const NOT_RUN = { kind: 'not-run', reason: 'the run ended before it' };
    const FILES = [
        toRunFile({ runId: 'run-1', change: toCells({ kind: 'passed' }, FAILED) }),
        toRunFile({ runId: 'run-2', seed: 2, change: toCells({ kind: 'passed' }, NOT_RUN) }),
        toRefusedFile('run-3', toCells(NOT_RUN, NOT_RUN))
    ];

    it('are counted by outcome, so that every run asked for is in one count: one refused, without a file or without the cell too', () => {
        const [{ laneCells }] = computeRight(toSide(FILES)).sides[0].cells;

        expect(laneCells).toEqual([
            {
                scenarioKey: 'missing-recipient-retry',
                feature: 'receipts',
                askedRuns: 5,
                passed: 2,
                failed: [],
                notRun: [{ runId: 'run-3', seed: 1, reason: 'the run ended before it' }],
                withoutFile: 2
            },
            {
                scenarioKey: 'edge-order-stream',
                feature: 'ordering',
                askedRuns: 5,
                passed: 0,
                failed: [{ runId: 'run-1', seed: 1, reasons: ['receiver: 7 of 8 arrived', 'sender: cancelled'] }],
                notRun: [
                    { runId: 'run-3', seed: 1, reason: 'the run ended before it' },
                    { runId: 'run-2', seed: 2, reason: 'the run ended before it' }
                ],
                withoutFile: 2
            },
            expect.objectContaining({
                scenarioKey: 'delivery-reload',
                passed: 0,
                notRun: ['run-1', 'run-3', 'run-2'].map((runId) => expect.objectContaining({ runId, reason: 'the file of the run does not name it' }))
            })
        ]);
    });

    it('are listed with each reason, and with what a failed one means', () => {
        const markdown = toAlmSevereSummaryMarkdown(computeRight(toSide(FILES)));

        expect(markdown).toContain('| poor | ws | ordering | edge-order-stream | 5 | 0 | 1 | 2 | 2 |');
        expect(markdown).toContain('- edge-order-stream failed in run-1: receiver: 7 of 8 arrived\n');
        expect(markdown).toContain('- missing-recipient-retry was not run in run-3: the run ended before it\n');
        expect(markdown).toContain('That alone is no product bug.');
    });

    it('are asked of every file, and a file of another version is refused', () => {
        const { cells: _, ...withoutCells } = toRunFile();

        expect(computeAlmSevereSummary([toSide([withoutCells])]).left).toEqual([expect.stringContaining('cells')]);
        expect(computeAlmSevereSummary([toSide([toRunFile({ change: { schemaVersion: 2 } })])]).left)
            .toEqual([expect.stringContaining('schemaVersion')]);
    });
});

it('is a trial when any run is, with each reason once', () => {
    const trial = { standing: { kind: 'trial', reasons: ['a short phase'] } };

    expect(computeRight(toSide([toRunFile()])).standing).toEqual({ kind: 'may-be-baseline' });
    expect(
        computeRight(toSide([
            toRunFile(),
            toRunFile({ runId: 'run-2', change: trial }),
            toRunFile({ runId: 'run-3', change: trial })
        ])).standing
    ).toEqual({ kind: 'trial', reasons: ['a short phase'] });
});

it('reads as one table per condition with a column per carrier, the odd results beside the median', () => {
    const files = [
        toOnlineRun('run-1', 1, { kind: 'online', afterMs: 2000 }),
        toOnlineRun('run-2', 1, { kind: 'online', afterMs: 3000 }),
        toOnlineRun('run-3', 2, { kind: 'online', afterMs: 9000 }),
        toOnlineRun('run-4', 3, { kind: 'not-recovered' }),
        toRefusedFile('run-5'),
        toRunFile({ runId: 'run-6', change: { carrier: 'rtc' } }),
        toRunFile({ runId: 'run-7', change: { carrier: 'rtc' }, measures: { online: { room: [{ phase: 'bad', online: 30, offline: 30, notJudged: 0 }] } } })
    ];
    const lines = toAlmSevereSummaryMarkdown(
        computeRight(toSide(files, { asked: [POOR_WS, { condition: 'poor', carrier: 'rtc', runs: 2 }] }))
    ).split('\n');

    expect(lines.filter((line) => line.startsWith('| Phase'))).toEqual(['| Phase | Messages | Measure | ws | rtc |']);
    expect(lines).toContain(
        '| whole run |  | until online, ms | 3000 (2000 to 9000); 1 not-recovered; within seed 1 2000 to 3000; between seeds 2000 to 9000 | 2000 |'
    );
    // Both rtc runs had one seed, so the brackets are its spread; 30 slots is the lower of the two.
    expect(lines).toContain('| bad |  | online slots | 45 | 30 (30 to 45) |');
    expect(lines).toContain('| bad | command | arrived / scheduled | 1.000 | 1.000 |');
    expect(lines).toContain('| poor | ws | 5 | 4 | 1 | 0 | 1, 1, 2, 3 |');
    expect(lines).toContain('- run-5: 2 issues, the first: no first send');
    // No run missed a message; the shares, which hold what matters of that, stay.
    expect(lines.some((line) => /missing(?!-recipient-retry)/u.test(line))).toBe(false);
    expect(lines.some((line) => line.includes('spread over those schedules'))).toBe(true);
});

it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)('marks the time until back to normal over ws alone as reported only: %s', (carrier) => {
    const summary = computeRight(
        toSide([toRunFile({ change: { carrier } })], { asked: [{ condition: 'poor', carrier, runs: 1 }] })
    );
    const uses = Map.groupBy(summary.sides[0].cells[0].figures, ({ use }) => use);

    expect((uses.get('reported-only') ?? []).map(({ measure }) => measure)).toEqual(
        carrier !== 'ws' ? [] : [
            'until back to normal, live',
            'until back to normal, command',
            'reconnect until back to normal, live',
            'reconnect until back to normal, command'
        ]
    );
    expect(toAlmSevereSummaryMarkdown(summary).includes('reported only, not for a gate')).toBe(carrier === 'ws');
});
