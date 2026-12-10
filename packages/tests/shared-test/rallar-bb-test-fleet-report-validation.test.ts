import { describe, expect, it } from 'vitest';
import {
    decodeControlFleetReportBundle,
    decodeControlFleetReportsResponse,
    decodeControlFleetRunReportCollection,
    RALLAR_BLACK_BOX_FLEET_REPORT_BUNDLE_MAX_BYTES,
    RALLAR_BLACK_BOX_FLEET_REPORT_FILE_MAX_BYTES,
    RALLAR_BLACK_BOX_FLEET_REPORT_VALIDATION_MAX_ISSUE_TEXT_LENGTH,
    RALLAR_BLACK_BOX_FLEET_REPORT_VALIDATION_MAX_ISSUES,
    toControlFleetReportRefusalText
} from '../../../packages/shared-test/rallar-bb-test/fleet-report-validation.ts';
import type {
    ControlFleetAgentRunOutcome,
    ControlFleetAggregateReport,
    ControlFleetRunReport
} from '../../../packages/shared-test/rallar-bb-test/fleet-report.ts';

function validAgent(): ControlFleetAgentRunOutcome {
    return {
        agentId: 'agent-1',
        label: {
            agentId: 'agent-1',
            region: 'eu-north',
            location: {
                latitude: 59.91,
                longitude: 10.75,
                precision: 'approximate'
            }
        },
        state: 'passed',
        ok: true,
        missing: false,
        flaky: false,
        stale: false,
        commandCount: 1,
        failedCommandCount: 0,
        resultCount: 1,
        eventCount: 2,
        diagnosticCount: 0,
        reconnectCount: 0,
        durationMs: 25,
        failureSignatureIds: []
    };
}

function validReport(
    distributedRunId = 'distributed-1',
    generatedAtEpochMs = 2_000
): ControlFleetRunReport {
    return {
        fleetReportSchemaVersion: 1,
        distributedRunId,
        controlRunId: `control-${distributedRunId}`,
        generatedAtEpochMs,
        state: 'passed',
        ok: true,
        group: {
            applicationId: 'rallar-server',
            workspaceId: 'default',
            groupId: 'fleet-room'
        },
        recipeIds: ['rtc-smoke'],
        summary: {
            agents: 1,
            regions: 1,
            passed: 1,
            failed: 0,
            missing: 0,
            flaky: 0,
            stale: 0,
            passRate: 1,
            failureGroups: 0
        },
        timing: {
            run: { count: 1, p50Ms: 25 },
            commands: { count: 1, p50Ms: 10 }
        },
        agents: [validAgent()],
        regions: [{
            region: 'eu-north',
            agentCount: 1,
            passed: 1,
            failed: 0,
            missing: 0,
            flaky: 0,
            stale: 0,
            passRate: 1,
            timing: { count: 1, p50Ms: 25 }
        }],
        failureSignatures: [],
        artifactRefs: {
            distributedRun: `/distributed-runs/${distributedRunId}`,
            controlRun: `/runs/control-${distributedRunId}`,
            fleetReport: `/fleet/reports/${distributedRunId}`
        }
    };
}

function withAgentLocation(
    report: ControlFleetRunReport,
    location: object
): object {
    const agent = validAgent();
    return {
        ...report,
        agents: [{ ...agent, label: { ...agent.label, location } }]
    };
}

function validAggregate(reportCount = 1): ControlFleetAggregateReport {
    return {
        generatedAtEpochMs: 3_000,
        reportCount,
        runCount: reportCount,
        agentCount: reportCount,
        regionCount: 1,
        passRate: 1,
        staleAgentCount: 0,
        flakyAgentCount: 0,
        failureGroupCount: 0,
        timing: {
            runs: { count: reportCount, p50Ms: 25 },
            commands: { count: reportCount, p50Ms: 10 }
        },
        regions: [{
            region: 'eu-north',
            agentCount: reportCount,
            passed: reportCount,
            failed: 0,
            missing: 0,
            flaky: 0,
            stale: 0,
            passRate: 1,
            timing: { count: reportCount, p50Ms: 25 }
        }],
        failureSignatures: []
    };
}

function validBundleFiles() {
    return {
        'fleet-report.json': '{"ok":true}',
        'summary.md': '# Fleet report',
        'agent-results.csv': 'agentId,state\nagent-1,passed\n',
        'failure-signatures.csv': 'signatureId,count\n'
    };
}

function bundle<Files extends object>(
    distributedRunId: string,
    files: Files
) {
    return {
        fleetReportSchemaVersion: 1,
        distributedRunId,
        generatedAtEpochMs: 3_000,
        files
    };
}

function deepFreeze<T>(value: T): T {
    if (value && typeof value === 'object') {
        Object.freeze(value);
        for (const child of Object.values(value)) {
            deepFreeze(child);
        }
    }
    return value;
}

describe('fleet report runtime decoding', () => {
    it('refuses a bare collection with one malformed report and keeps the accepted report in the refusal', () => {
        const valid = validReport('distributed-valid', 2_000);
        const invalid = { ...validReport('distributed-invalid', 1_000), fleetReportSchemaVersion: 9 };

        const result = decodeControlFleetRunReportCollection([invalid, valid]);

        expect(result.right).toBeUndefined();
        expect(result.left).toMatchObject({ sourceCount: 2, omittedIssueCount: 0 });
        expect(result.left?.acceptedReports.map((report) => report.distributedRunId))
            .toEqual(['distributed-valid']);
        expect(result.left?.issues.map((issue) => issue.source)).toEqual(['report']);
    });

    it('decodes a collection without issues to its reports in deterministic order', () => {
        const older = validReport('distributed-older', 1_000);
        const newer = validReport('distributed-newer', 2_000);

        const result = decodeControlFleetRunReportCollection([older, newer]);

        expect(result.left).toBeUndefined();
        expect(result.right?.map((report) => report.distributedRunId)).toEqual([
            'distributed-newer',
            'distributed-older'
        ]);
    });

    it('refuses a collection that is not an array with no accepted reports', () => {
        const result = decodeControlFleetRunReportCollection({ reports: [] });

        expect(result.left).toEqual({
            acceptedReports: [],
            sourceCount: 0,
            issues: [{
                source: 'response',
                code: 'invalid-type',
                path: '$.reports',
                message: 'Fleet reports must be an array.',
                distributedRunId: undefined
            }],
            omittedIssueCount: 0
        });
    });

    it('refuses an agent location without a precision', () => {
        const result = decodeControlFleetRunReportCollection([
            withAgentLocation(validReport(), { latitude: 59.91, longitude: 10.75 })
        ]);

        expect(result.right).toBeUndefined();
        expect(result.left?.acceptedReports).toEqual([]);
        expect(result.left?.issues).toEqual([{
            source: 'report',
            code: 'invalid-value',
            path: '$.reports[distributedRunId="distributed-1"].agents[0].label.location.precision',
            message: 'Location precision must be exact or approximate.',
            distributedRunId: 'distributed-1'
        }]);
    });

    it('decodes a schema-v1 report to its domain fields only and repairs a legacy missing label agentId', () => {
        const { agentId: _omittedLabelAgentId, ...legacyLabel } = validAgent().label;
        const validRegion = validReport().regions[0];
        const report = {
            ...validReport(),
            group: { ...validReport().group, futureGroupField: 1 },
            timing: { ...validReport().timing, run: { ...validReport().timing.run, futureTimingField: 1 } },
            agents: [{
                ...validAgent(),
                label: {
                    ...legacyLabel,
                    location: { ...legacyLabel.location, futureLocationField: 1 },
                    futureLabelField: 'dropped'
                },
                futureAgentField: 1
            }],
            regions: [{ ...validRegion, futureRegionField: 1 }],
            futureReportField: { enabled: true }
        };
        const before = JSON.stringify(report);
        deepFreeze(report);

        const result = decodeControlFleetRunReportCollection([report]);

        expect(result.left).toBeUndefined();
        expect(result.right).toEqual([validReport()]);
        expect(JSON.stringify(report)).toBe(before);
    });

    it('refuses a run report that is not an object', () => {
        const result = decodeControlFleetRunReportCollection([[]]);

        expect(result.right).toBeUndefined();
        expect(result.left?.acceptedReports).toEqual([]);
        expect(result.left?.issues).toEqual([{
            source: 'report',
            code: 'invalid-type',
            path: '$.reports[unidentified]',
            message: 'Fleet run report must be an object.',
            distributedRunId: undefined
        }]);
    });

    it.each(
        [
            ['unsupported schema version', (report: ControlFleetRunReport): object => ({
                ...report,
                fleetReportSchemaVersion: 2
            }), 'unsupported-schema-version'],
            [
                'invalid latitude',
                (report: ControlFleetRunReport): object => withAgentLocation(report, { latitude: 91, longitude: 10.75 }),
                'invalid-coordinate'
            ],
            [
                'invalid longitude',
                (report: ControlFleetRunReport): object => withAgentLocation(report, { latitude: 59.91, longitude: Number.NaN }),
                'invalid-coordinate'
            ],
            ['malformed agent collection', (report: ControlFleetRunReport): object => ({
                ...report,
                agents: {}
            }), 'invalid-type'],
            ['non-finite JSON number', (report: ControlFleetRunReport): object => ({
                ...report,
                runDurationMs: JSON.parse('{"value":1e400}').value
            }), 'invalid-value'],
            ['non-finite optional timing percentile', (report: ControlFleetRunReport): object => ({
                ...report,
                timing: {
                    ...report.timing,
                    run: { ...report.timing.run, p95Ms: JSON.parse('{"value":1e400}').value }
                }
            }), 'invalid-value'],
            ['malformed failure affected-agent collection', (report: ControlFleetRunReport): object => ({
                ...report,
                failureSignatures: [{
                    signatureId: 'failure-1',
                    category: 'runtime',
                    title: 'Runtime failure',
                    normalizedMessage: 'failed',
                    count: 1,
                    affectedAgents: 'agent-1',
                    affectedRegions: [],
                    affectedRuns: ['distributed-1'],
                    likelyCause: 'runtime',
                    nextAction: 'retry'
                }]
            }), 'invalid-type']
        ] as const
    )('refuses %s', (_label, malform, issueCode) => {
        const result = decodeControlFleetRunReportCollection([malform(validReport())]);

        expect(result.right).toBeUndefined();
        expect(result.left?.acceptedReports).toEqual([]);
        expect(result.left?.issues.map((issue) => issue.code)).toContain(issueCode);
    });

    it('names every retained refusal issue on one line, then the omitted count', () => {
        const refusal = {
            issues: [
                { source: 'report', code: 'invalid-type', path: '$.reports', message: 'Fleet reports must be an array.' },
                { source: 'bundle', code: 'missing-bundle-file', path: '$.files["summary.md"]', message: 'Missing.' }
            ],
            omittedIssueCount: 3
        } as const;

        expect(toControlFleetReportRefusalText(refusal)).toBe(
            'invalid-type at $.reports: Fleet reports must be an array.; missing-bundle-file at $.files["summary.md"]: Missing.; 3 additional issues omitted'
        );
        expect(toControlFleetReportRefusalText({ ...refusal, omittedIssueCount: 0 })).toBe(
            'invalid-type at $.reports: Fleet reports must be an array.; missing-bundle-file at $.files["summary.md"]: Missing.'
        );
    });

    it('decodes a complete response to its domain fields only', () => {
        const response = {
            reports: [{ ...validReport(), futureReportField: true }],
            aggregate: {
                ...validAggregate(),
                timing: { ...validAggregate().timing, futureTimingField: true },
                futureAggregateField: true
            },
            nextCursor: 'future-cursor'
        };

        const result = decodeControlFleetReportsResponse(response);

        expect(result.left).toBeUndefined();
        expect(result.right).toEqual({ reports: [validReport()], aggregate: validAggregate() });
    });

    it('refuses a response that is not an object with nothing accepted', () => {
        const result = decodeControlFleetReportsResponse('reports');

        expect(result.left).toEqual({
            acceptedReports: [],
            acceptedAggregate: undefined,
            sourceCount: 0,
            issues: [{
                source: 'response',
                code: 'invalid-type',
                path: '$',
                message: 'Fleet reports response must be an object.',
                distributedRunId: undefined
            }],
            omittedIssueCount: 0
        });
    });

    it('refuses a response whose aggregate is malformed and keeps its accepted reports', () => {
        const result = decodeControlFleetReportsResponse({
            reports: [validReport()],
            aggregate: { ...validAggregate(), passRate: 'all' }
        });

        expect(result.right).toBeUndefined();
        expect(result.left?.acceptedAggregate).toBeUndefined();
        expect(result.left?.acceptedReports.map((report) => report.distributedRunId))
            .toEqual(['distributed-1']);
        expect(result.left?.issues).toEqual([{
            source: 'aggregate',
            code: 'invalid-type',
            path: '$.aggregate.passRate',
            message: 'Value must be a finite number.',
            distributedRunId: undefined
        }]);
    });

    it('keeps valid nonconflicting reports while quarantining every duplicate and malformed source deterministically', () => {
        const newest = validReport('distributed-z', 5_000);
        const sameTime = validReport('distributed-a', 5_000);
        const duplicateOld = validReport('distributed-duplicate', 1_000);
        const duplicateNew = validReport('distributed-duplicate', 9_000);
        const malformed = withAgentLocation(
            validReport('distributed-malformed', 8_000),
            { latitude: 59.91, longitude: 181, precision: 'approximate' }
        );
        const reports = [duplicateOld, newest, malformed, sameTime, duplicateNew];
        const before = JSON.stringify(reports);
        deepFreeze(reports);

        const forward = decodeControlFleetReportsResponse({
            reports,
            aggregate: validAggregate(reports.length)
        });
        const reversed = decodeControlFleetReportsResponse({
            reports: [...reports].reverse(),
            aggregate: validAggregate(reports.length)
        });

        expect(forward.right).toBeUndefined();
        expect(forward.left).toMatchObject({ sourceCount: 5, omittedIssueCount: 0 });
        expect(forward.left?.acceptedAggregate).toMatchObject({ reportCount: 5 });
        expect(forward.left?.acceptedReports.map((report) => report.distributedRunId)).toEqual([
            'distributed-a',
            'distributed-z'
        ]);
        expect(forward.left?.issues.map((issue) => issue.code)).toEqual([
            'duplicate-distributed-run-id',
            'invalid-coordinate'
        ]);
        expect(reversed.left?.acceptedReports).toEqual(forward.left?.acceptedReports);
        expect(reversed.left?.issues).toEqual(forward.left?.issues);
        expect(JSON.stringify(reports)).toBe(before);
    });

    it('bounds stable issue output at 64 while keeping exact omitted and source counts', () => {
        const reports = Array.from({ length: 70 }, (_, index) => ({
            ...validReport(`distributed-${String(index).padStart(3, '0')}-${'x'.repeat(1_024)}`),
            fleetReportSchemaVersion: 99
        }));

        const result = decodeControlFleetReportsResponse({
            reports: [...reports].reverse(),
            aggregate: validAggregate(reports.length)
        });
        const permuted = decodeControlFleetReportsResponse({
            reports,
            aggregate: validAggregate(reports.length)
        });

        expect(result.left).toMatchObject({
            acceptedReports: [],
            sourceCount: 70,
            omittedIssueCount: 6
        });
        expect(result.left?.issues).toHaveLength(
            RALLAR_BLACK_BOX_FLEET_REPORT_VALIDATION_MAX_ISSUES
        );
        expect(
            result.left?.issues.every((issue) =>
                issue.path.length <= RALLAR_BLACK_BOX_FLEET_REPORT_VALIDATION_MAX_ISSUE_TEXT_LENGTH &&
                issue.message.length <= RALLAR_BLACK_BOX_FLEET_REPORT_VALIDATION_MAX_ISSUE_TEXT_LENGTH
            )
        ).toBe(true);
        expect(permuted.left?.issues).toEqual(result.left?.issues);
        expect(permuted.left?.omittedIssueCount).toBe(result.left?.omittedIssueCount);
    });
});

describe('fleet report bundle runtime decoding', () => {
    it('decodes exactly the four contract files with their text and drops unknown envelope fields', () => {
        const files = validBundleFiles();
        const envelope = {
            ...bundle('distributed-1', files),
            futureBundleField: 'dropped'
        };

        const result = decodeControlFleetReportBundle(envelope, 'distributed-1');

        expect(result.left).toBeUndefined();
        expect(result.right).toEqual(bundle('distributed-1', files));
    });

    it('refuses a bundle that is not an object', () => {
        const result = decodeControlFleetReportBundle(null, 'distributed-1');

        expect(result.left).toEqual({
            issues: [{
                source: 'bundle',
                code: 'invalid-type',
                path: '$',
                message: 'Fleet report bundle must be an object.',
                distributedRunId: undefined
            }],
            omittedIssueCount: 0
        });
    });

    it.each(
        [
            [
                'unsupported schema',
                { ...bundle('distributed-1', validBundleFiles()), fleetReportSchemaVersion: 2 },
                'unsupported-schema-version'
            ],
            ['wrong requested identity', bundle('other-run', validBundleFiles()), 'bundle-run-id-mismatch'],
            [
                'a missing file',
                bundle('distributed-1', {
                    'fleet-report.json': '{}',
                    'summary.md': '',
                    'agent-results.csv': ''
                }),
                'missing-bundle-file'
            ],
            [
                'an extra file',
                bundle('distributed-1', {
                    ...validBundleFiles(),
                    'unexpected.txt': 'no'
                }),
                'unexpected-bundle-file'
            ],
            [
                'a non-text file',
                bundle('distributed-1', {
                    ...validBundleFiles(),
                    'summary.md': new Uint8Array()
                }),
                'invalid-type'
            ]
        ] as const
    )('refuses %s', (_label, envelope, issueCode) => {
        const result = decodeControlFleetReportBundle(envelope, 'distributed-1');

        expect(result.right).toBeUndefined();
        expect(result.left?.issues.map((issue) => issue.code)).toContain(issueCode);
    });

    it('measures per-file limits in UTF-8 bytes at the exact boundary', () => {
        const exactUtf8 = 'é'.repeat(
            RALLAR_BLACK_BOX_FLEET_REPORT_FILE_MAX_BYTES / 2
        );
        const exactFiles = {
            'fleet-report.json': exactUtf8,
            'summary.md': '',
            'agent-results.csv': '',
            'failure-signatures.csv': ''
        };
        const oversized = bundle('distributed-1', {
            ...exactFiles,
            'fleet-report.json': `${exactUtf8}é`
        });

        expect(decodeControlFleetReportBundle(bundle('distributed-1', exactFiles), 'distributed-1').left)
            .toBeUndefined();
        expect(decodeControlFleetReportBundle(oversized, 'distributed-1').left).toMatchObject({
            issues: [expect.objectContaining({ code: 'bundle-file-too-large' })]
        });
    });

    it('measures the aggregate UTF-8 limit independently of each file limit', () => {
        const perFile = 'x'.repeat(
            RALLAR_BLACK_BOX_FLEET_REPORT_BUNDLE_MAX_BYTES / 4
        );
        const exactFiles = {
            'fleet-report.json': perFile,
            'summary.md': perFile,
            'agent-results.csv': perFile,
            'failure-signatures.csv': perFile
        };

        expect(
            decodeControlFleetReportBundle(
                bundle('distributed-1', exactFiles),
                'distributed-1'
            ).left
        ).toBeUndefined();
        expect(
            decodeControlFleetReportBundle(
                bundle('distributed-1', {
                    ...exactFiles,
                    'summary.md': `${perFile}x`
                }),
                'distributed-1'
            ).left
        ).toMatchObject({
            issues: [expect.objectContaining({ code: 'bundle-too-large' })]
        });
    });

    it('measures sizes of the files that decoded even when another file is missing', () => {
        const perFile = 'x'.repeat(RALLAR_BLACK_BOX_FLEET_REPORT_FILE_MAX_BYTES + 1);
        const result = decodeControlFleetReportBundle(
            bundle('distributed-1', {
                'fleet-report.json': perFile,
                'summary.md': perFile,
                'agent-results.csv': perFile,
                'unexpected.txt': 'no'
            }),
            'distributed-1'
        );

        expect(result.left?.issues.map((issue) => issue.code)).toEqual([
            'bundle-file-too-large',
            'bundle-file-too-large',
            'bundle-file-too-large',
            'bundle-too-large',
            'missing-bundle-file',
            'unexpected-bundle-file'
        ]);
    });
});
