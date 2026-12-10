import { load } from 'js-yaml';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

import { ALM_CONFORMANCE_CARRIERS } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { ALM_CONFORMANCE_LANE_FAMILIES } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts';
import { ALM_LANE_FAMILY_TIMEOUT_MS } from '@shared-test/rallar-bb-test/conformance/alm/lane/alm-lane-family-timeout-ms.ts';
import {
    ALM_LANE_JOB_NAME_PATTERN,
    toAlmLaneResultArtifactPrefix
} from '@shared-test/rallar-bb-test/conformance/alm/ledger/alm-lane-workflow-names.ts';
import { UNREACHED_ORDERED_TRACK_RATE } from '@shared-test/rallar-bb-test/conformance/alm/to-ordered-track-rate-commands.ts';
import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import apiDefaults from '../../../apps/api-v1/resources/configuration/defaults-config.json' with { type: 'json' };
import { decodeApiV1WsCapacityLimits } from '../../../apps/api-v1/src/configuration/decode-api-v1-ws-capacity-limits.ts';
import { toAlmObservationMatrixValues, type AlmObservationMatrixEntry } from './alm-observation-matrix-entry.ts';
import {
    toEvaluatedActionInputs,
    toEvaluatedWorkflowText,
    type WorkflowActionInput
} from './to-evaluated-workflow-text.ts';

interface WorkflowStep {
    readonly name?: string;
    readonly id?: string;
    readonly if?: string;
    readonly run?: string;
    readonly uses?: string;
    readonly env?: Readonly<Record<string, string>>;
    readonly with?: Readonly<Record<string, string | number>>;
}

interface WorkflowService {
    readonly image: string;
}

interface WorkflowJob {
    readonly name?: string;
    readonly 'continue-on-error'?: boolean;
    readonly 'timeout-minutes'?: number;
    readonly if?: string;
    readonly needs?: string | readonly string[];
    readonly outputs?: Readonly<Record<string, string>>;
    readonly services?: Readonly<Record<string, WorkflowService>>;
    readonly env?: Readonly<Record<string, string>>;
    readonly steps?: readonly WorkflowStep[];
    readonly strategy?: Readonly<{
        matrix: Readonly<{ carrier?: readonly string[]; include?: readonly AlmObservationMatrixEntry[]; }>;
    }>;
    readonly uses?: string;
    readonly with?: Readonly<Record<string, string>>;
}

interface WorkflowPushTrigger {
    readonly branches?: readonly string[];
    readonly 'paths-ignore'?: readonly string[];
}

interface WorkflowCallInput {
    readonly description: string;
    readonly type: string;
    readonly required: boolean;
    readonly default: string | boolean;
}

interface WorkflowTriggers {
    readonly push?: WorkflowPushTrigger;
    readonly pull_request?: Readonly<{ types: readonly string[]; }>;
    readonly workflow_call?: Readonly<{ inputs: Readonly<Record<string, WorkflowCallInput>>; }>;
}

interface WorkflowConcurrency {
    readonly group: string;
    readonly 'cancel-in-progress': boolean;
}

interface WorkflowDocument {
    readonly concurrency?: WorkflowConcurrency;
    readonly jobs: Readonly<Record<string, WorkflowJob>>;
    readonly on: WorkflowTriggers;
}

interface ActionInput extends WorkflowActionInput {
    readonly description: string;
    readonly required: boolean;
}

interface ActionDocument {
    readonly inputs: Readonly<Record<string, ActionInput>>;
    readonly runs: Readonly<{ steps: readonly WorkflowStep[]; }>;
}

interface PackageManifest {
    readonly scripts: Readonly<Record<string, string>>;
}

interface AdmissionEvent {
    readonly eventName: 'push' | 'workflow_dispatch' | 'pull_request';
    /** The pull request's draft flag; `null` for an event without a pull request. */
    readonly draft: boolean | null;
    /** The detection job's output; empty when that job was skipped or failed. */
    readonly runFullScope: string;
}

const repoRoot = path.resolve(__dirname, '../../..');
const ALM_LANE_ACTION = './.github/actions/alm-conformance-lane';
const ALM_LANE_RESULTS_ACTION = './.github/actions/alm-conformance-lane-results';
const UPLOAD_ARTIFACT = 'actions/upload-artifact@v7';
const ALM_WORKFLOW = './.github/workflows/alm-conformance-observation.yml';
const NAVIGATION_WORKFLOW = './.github/workflows/navigation-report-observation.yml';
const observation = readWorkflow('.github/workflows/alm-conformance-observation.yml');
const laneAction = readAction('.github/actions/alm-conformance-lane/action.yml');
const laneSteps = laneAction.runs.steps;
const resultsAction = readAction('.github/actions/alm-conformance-lane-results/action.yml');
const resultSteps = resultsAction.runs.steps;
const releaseGate = readWorkflow('.github/workflows/release-gate.yml');
const observationLane = observation.jobs['alm-conformance-observation'];
const requiredCarrierLane = observation.jobs['alm-required-carrier-observation'];
/** Every leg of the full scope the observation workflow runs, across its two lane jobs. */
const observationMatrix = [observationLane, requiredCarrierLane].flatMap((job) => job.strategy?.matrix.include ?? []);
const gateLane = releaseGate.jobs['alm-full'];
const WS_LEGS = [
    { carrier: 'ws', families: 'two-agent,addressed,same-context' },
    { carrier: 'ws', families: 'three-agent,same-principal,four-role' }
] as const satisfies readonly AlmObservationMatrixEntry[];
/** Every event the workflow starts on, whether its detection runs and whether its lane observes. */
const ADMISSION_CASES = [
    { event: { eventName: 'push', draft: null, runFullScope: '' }, detects: false, observes: true },
    { event: { eventName: 'workflow_dispatch', draft: null, runFullScope: '' }, detects: false, observes: true },
    { event: { eventName: 'pull_request', draft: true, runFullScope: '' }, detects: false, observes: false },
    { event: { eventName: 'pull_request', draft: false, runFullScope: 'true' }, detects: true, observes: true },
    { event: { eventName: 'pull_request', draft: false, runFullScope: 'false' }, detects: true, observes: false },
    // A failed detection leaves the output empty, which runs the full scope.
    { event: { eventName: 'pull_request', draft: false, runFullScope: '' }, detects: true, observes: true }
] as const satisfies readonly { event: AdmissionEvent; detects: boolean; observes: boolean; }[];

describe('ALM conformance lane workflows', () => {
    it('runs the smoke scope as a required Release Gate lane within 20 minutes', () => {
        const lane = readWorkflow('.github/workflows/release-gate.yml').jobs['alm-smoke'];

        expect(lane.strategy?.matrix.carrier).toEqual(ALM_CONFORMANCE_CARRIERS);
        expect(lane['continue-on-error']).toBeUndefined();
        expect(lane['timeout-minutes']).toBe(20);
        // Passing no families keeps every family in one job and the artifact names without a family suffix.
        expect(lane.steps?.find((step) => step.uses === ALM_LANE_ACTION)?.with).toEqual({
            carrier: '${{ matrix.carrier }}',
            scope: 'smoke'
        });
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('uploads the smoke lane over %s under names without a family suffix', (carrier) => {
        const steps = readWorkflow('.github/workflows/release-gate.yml').jobs['alm-smoke'].steps ?? [];
        const resultsStep = steps.find((step) => step.uses === ALM_LANE_RESULTS_ACTION);
        const inputs = toEvaluatedActionInputs(resultsAction.inputs, resultsStep?.with ?? {}, {
            'matrix.carrier': carrier
        });
        const values = { ...inputs, 'github.sha': 'abc123' };

        expect(resultSteps.map((step) => toEvaluatedWorkflowText(String(step.with?.name), values))).toEqual([
            `alm-conformance-lane-${carrier}-smoke-abc123`,
            `alm-lane-result-${carrier}-smoke-abc123`
        ]);
    });

    it('starts itself on main pushes, ready pull requests and dispatch, beside no other workflow', () => {
        const deploy = readWorkflow('.github/workflows/deploy.yml');

        expect(observation.on.push?.branches).toEqual(['main']);
        expect(observation.on.push?.['paths-ignore']).toEqual(deploy.on.push?.['paths-ignore']);
        expect(observation.on.pull_request?.types).toEqual(['opened', 'synchronize', 'reopened', 'ready_for_review']);
        expect(Object.keys(observation.on).sort()).toEqual(['pull_request', 'push', 'workflow_dispatch']);
        expect(observation.concurrency).toEqual({
            group: 'alm-conformance-observation-${{ github.event.pull_request.number || github.run_id }}',
            'cancel-in-progress': true
        });
    });

    it.each([
        { jobId: 'alm-conformance-observation', needs: 'alm-changes' },
        { jobId: 'alm-required-carrier-observation', needs: undefined }
    ])('observes the full scope on PostgreSQL at the event\'s own commit: $jobId', ({ jobId, needs }) => {
        const lane = observation.jobs[jobId];
        const steps = lane.steps ?? [];
        const migration = steps.findIndex((step) => step.run === 'npm run db:migrate');
        const laneStep = steps.findIndex((step) => step.uses === ALM_LANE_ACTION);

        expect(Object.keys(observation.jobs).sort()).toEqual([
            'alm-changes',
            'alm-conformance-observation',
            'alm-replan-exposure',
            'alm-required-carrier-observation'
        ]);
        expect(lane['continue-on-error']).toBe(true);
        expect(lane['timeout-minutes']).toBe(60);
        expect(lane.needs).toBe(needs);
        expect(lane.services?.postgres.image).toBe('postgres:16');
        expect(readCheckout(lane).with).not.toHaveProperty('ref');
        expect(migration).toBeGreaterThan(-1);
        expect(laneStep).toBeGreaterThan(migration);
        expect(steps[laneStep].with).toEqual({
            carrier: '${{ matrix.carrier }}',
            scope: 'full',
            families: '${{ matrix.families }}'
        });
    });

    it('observes rtc, which took over 30 minutes as one job, as two jobs by family and rtc-with-ws-fallback as one', () => {
        expect(observationLane.strategy?.matrix).toEqual({
            include: [
                { carrier: 'rtc', families: 'two-agent,addressed,same-context' },
                { carrier: 'rtc', families: 'three-agent,same-principal,four-role' },
                { carrier: 'rtc-with-ws-fallback', families: '' }
            ]
        });
    });

    it('runs ws, the required carrier, as two jobs by family in the Release Gate and in its own observation job, and in no pull request\'s observation', () => {
        const gateCarriers = new Set(gateLane.strategy?.matrix.include?.map((entry) => entry.carrier));

        expect(gateLane.strategy?.matrix).toEqual({ include: WS_LEGS });
        expect(requiredCarrierLane.strategy?.matrix).toEqual({ include: WS_LEGS });
        expect(observationLane.strategy?.matrix.include?.filter((entry) => gateCarriers.has(entry.carrier))).toEqual([]);
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('runs every family over %s exactly once across its jobs', (carrier) => {
        const familyLists = observationMatrix.filter((entry) => entry.carrier === carrier).map((entry) => entry.families);
        const namedFamilies = familyLists.flatMap((families) => families === '' ? [] : families.split(','));

        expect(familyLists.length).toBeGreaterThan(0);
        // One job runs every family with an empty list; split jobs each name theirs.
        expect(familyLists.includes('')).toBe(familyLists.length === 1);
        expect([...namedFamilies].sort()).toEqual(familyLists.length === 1 ? [] : [...ALM_CONFORMANCE_LANE_FAMILIES].sort());
    });

    it('detects the pull request\'s ALM changes from its base and head with the selection command', () => {
        const detection = observation.jobs['alm-changes'];
        const checkout = readCheckout(detection);

        expect(detection.name).toBe('Detect ALM lane changes');
        expect(detection.outputs?.run_full_scope).toBe('${{ steps.detect.outputs.run_full_scope }}');
        expect(checkout.with).not.toHaveProperty('ref');
        expect(checkout.with?.['fetch-depth']).toBe(0);
        expect(detection.steps?.find((step) => step.id === 'detect')?.run).toBe(
            'node scripts/alm-lane-selection.mjs --base "${{ github.event.pull_request.base.sha }}"' +
                ' --head "${{ github.event.pull_request.head.sha }}"'
        );
    });

    it.each(ADMISSION_CASES)(
        'admits the detection and the observation for %j',
        ({ event, detects, observes }) => {
            const lane = observation.jobs['alm-conformance-observation'];

            expect(lane.if?.startsWith('${{ !cancelled() && ')).toBe(true);
            expect(isAdmitted(observation.jobs['alm-changes'].if, event)).toBe(detects);
            expect(isAdmitted(lane.if, event)).toBe(observes);
            // On a pull request the Release Gate's alm-full lane runs the required carriers instead.
            expect(isAdmitted(requiredCarrierLane.if, event)).toBe(event.eventName !== 'pull_request');
        }
    );

    it('observes the three-agent family over rtc once more at the server\'s default re-plan age, blocking nothing, on main pushes and on dispatch only', () => {
        const exposure = observation.jobs['alm-replan-exposure'];
        const steps = exposure.steps ?? [];
        const migration = steps.findIndex((step) => step.run === 'npm run db:migrate');
        const laneStep = steps.findIndex((step) => step.uses === ALM_LANE_ACTION);

        expect(exposure['continue-on-error']).toBe(true);
        expect(exposure.needs).toBeUndefined();
        expect(exposure.services?.postgres.image).toBe('postgres:16');
        expect(exposure.env?.RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS)
            .toBe(String(apiDefaults.topology.planning.rttReplanMinimumLayoutAgeMs));
        expect(migration).toBeGreaterThan(-1);
        expect(laneStep).toBeGreaterThan(migration);
        expect(steps[laneStep].with).toEqual({ carrier: 'rtc', scope: 'full', families: 'three-agent' });
        for (const { event, observes } of ADMISSION_CASES) {
            expect(isAdmitted(exposure.if, event), JSON.stringify(event)).toBe(observes && event.eventName !== 'pull_request');
        }
    });

    it('keeps the exposed leg out of the ledger', () => {
        const exposure = observation.jobs['alm-replan-exposure'];
        const uploads = (exposure.steps ?? []).filter((step) => step.uses === UPLOAD_ARTIFACT);
        const names = uploads.map((step) => toEvaluatedWorkflowText(String(step.with?.name), { 'github.sha': 'abc123' }));
        const laneNames = observationMatrix.flatMap((entry) => toLaneUploadNames(entry, 'abc123'));

        expect(ALM_LANE_JOB_NAME_PATTERN.exec(exposure.name ?? '')).toBeNull();
        expect(uploads.map((step) => step.if)).toEqual(['${{ always() }}', '${{ always() }}']);
        for (const name of names) {
            expect(ALM_CONFORMANCE_CARRIERS.filter((carrier) => name.startsWith(toAlmLaneResultArtifactPrefix(carrier))), name)
                .toEqual([]);
            expect(laneNames, name).not.toContain(name);
        }
    });

    it('runs the required carriers\' full scope as a blocking Release Gate lane on PostgreSQL, only when its caller asks', () => {
        const steps = gateLane.steps ?? [];
        const migration = steps.findIndex((step) => step.run === 'npm run db:migrate');
        const laneStep = steps.findIndex((step) => step.uses === ALM_LANE_ACTION);

        expect(releaseGate.on.workflow_call?.inputs.alm_full_scope).toEqual({
            description: 'Run the ALM conformance lane full scope over its required carriers',
            required: false,
            default: false,
            type: 'boolean'
        });
        expect(gateLane.if).toBe('${{ inputs.alm_full_scope }}');
        expect(gateLane['continue-on-error']).toBeUndefined();
        expect(gateLane['timeout-minutes']).toBe(requiredCarrierLane['timeout-minutes']);
        expect(gateLane.services?.postgres.image).toBe('postgres:16');
        expect(readCheckout(gateLane).with?.ref).toBe('${{ github.event_name == \'workflow_dispatch\' && github.sha || inputs.candidate_ref }}');
        expect(migration).toBeGreaterThan(-1);
        expect(laneStep).toBeGreaterThan(migration);
        expect(steps[laneStep].with).toEqual(requiredCarrierLane.steps?.find((step) => step.uses === ALM_LANE_ACTION)?.with);
    });

    it('asks for the required carriers\' full scope from the Branch Release Gate\'s own detection, and never from the deploy', () => {
        const branchGate = readWorkflow('.github/workflows/branch-release-gate.yml');
        const deploy = readWorkflow('.github/workflows/deploy.yml');
        const detection = branchGate.jobs['alm-changes'];
        const release = branchGate.jobs['release-gate'];
        const observationDetection = observation.jobs['alm-changes'];

        expect(Object.keys(branchGate.jobs).filter((jobId) => jobId.startsWith('alm-'))).toEqual(['alm-changes']);
        expect(detection.name).toBe(observationDetection.name);
        expect(detection.if).toBe('${{ !cancelled() && github.event.pull_request.draft == false }}');
        expect(detection.outputs).toEqual(observationDetection.outputs);
        expect(readCheckout(detection).with).toEqual({ ref: '${{ github.event.pull_request.head.sha }}', 'fetch-depth': 0 });
        expect(detection.steps?.find((step) => step.id === 'detect')?.run)
            .toBe(observationDetection.steps?.find((step) => step.id === 'detect')?.run);
        expect(toNeeds(release)).toContain('alm-changes');
        for (const { event, observes } of ADMISSION_CASES.filter(({ event }) => event.draft === false)) {
            expect(isAdmitted(release.with?.alm_full_scope, event), JSON.stringify(event)).toBe(observes);
        }
        expect(Object.keys(deploy.jobs).filter((jobId) => jobId.startsWith('alm-'))).toEqual([]);
        expect(deploy.jobs['release-gate'].with).not.toHaveProperty('alm_full_scope');
        for (const workflow of [branchGate, deploy]) {
            expect(Object.values(workflow.jobs).filter((job) => job.uses === ALM_WORKFLOW)).toEqual([]);
        }
    });
});

describe('ALM conformance lane action', () => {
    it.each([
        { scope: 'smoke', refused: false },
        { scope: 'full', refused: false },
        { scope: '', refused: true },
        { scope: 'Smoke', refused: true },
        { scope: 'everything', refused: true }
    ])('refuses a scope other than smoke or full before anything runs: %j', ({ scope, refused }) => {
        const [refusal] = laneSteps;
        // Checked before the script runs, so a misplaced step never starts a lane.
        expect(refusal.name).toBe('Refuse an unknown ALM lane scope');
        const result = spawnSync('bash', ['-e', '-c', refusal.run ?? ''], {
            env: { ...process.env, ALM_LANE_SCOPE: scope },
            encoding: 'utf8'
        });

        expect(refusal.if).toBeUndefined();
        expect(refusal.env?.ALM_LANE_SCOPE).toBe('${{ inputs.scope }}');
        expect(result.status !== 0).toBe(refused);
    });

    it('runs each scope\'s script with Playwright\'s global timeout below its job\'s time limit', () => {
        const smoke = laneSteps.find((step) => step.if === '${{ inputs.scope == \'smoke\' }}');
        const full = laneSteps.find((step) => step.if === '${{ inputs.scope == \'full\' }}');
        const smokeLimit = readWorkflow('.github/workflows/release-gate.yml').jobs['alm-smoke']['timeout-minutes'];
        const fullLimits = [observationLane, requiredCarrierLane, gateLane].map((job) => job['timeout-minutes'] ?? 0);

        expect(smoke?.run).toBe('npm run test:rallar:full-stack:memory:alm -- --global-timeout=840000');
        expect(full?.run).toBe('npm run test:rallar:full-stack:postgres:alm -- --global-timeout=3300000');
        expect(840_000).toBeLessThan((smokeLimit ?? 0) * 60_000);
        for (const fullLimit of fullLimits) {
            expect(3_300_000).toBeLessThan(fullLimit * 60_000);
        }
    });

    it('starts the lane\'s API with the longest RTT re-plan age the server accepts, unless the caller states one', () => {
        const scripts = readPackageScripts();
        // `docs/environment-variables.md`: the server accepts a re-plan age of 0 to 120000 ms.
        const replanAge = 'RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS=' +
            '${RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS:-120000}';

        for (const script of ['test:rallar:full-stack:memory:alm', 'test:rallar:full-stack:postgres:alm']) {
            expect(scripts[script]?.split(' '), script).toContain(replanAge);
        }
    });

    it('starts the lane\'s API at the raised cells\' ordered track rate, every other caps figure the default', () => {
        const scripts = readPackageScripts();
        const prefix = 'RALLAR_WS_CAPACITY_LIMITS_JSON=';

        for (const script of ['test:rallar:full-stack:memory:alm', 'test:rallar:full-stack:postgres:alm']) {
            const assignment = scripts[script]?.split(' ').find((token) => token.startsWith(prefix)) ?? '';
            const decoded = decodeApiV1WsCapacityLimits(JSON.parse(assignment.slice(prefix.length).replaceAll('\'', '')));

            // Ruled 2026-12-09 (S7-T2): the 17 cells that raise the browser's own figure must meet the server at it.
            expect(decoded.right, script).toEqual({
                ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
                sender: {
                    ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender,
                    trackSendRate: {
                        perSecond: UNREACHED_ORDERED_TRACK_RATE.sendsPerSecond,
                        burst: UNREACHED_ORDERED_TRACK_RATE.burst
                    }
                }
            });
        }
    });

    it('keeps a family test\'s own time limit below the full scope\'s global timeout', () => {
        const full = laneSteps.find((step) => step.if === '${{ inputs.scope == \'full\' }}');
        const fullGlobalTimeoutMs = Number(/--global-timeout=(\d+)/u.exec(full?.run ?? '')?.[1]);

        expect(ALM_LANE_FAMILY_TIMEOUT_MS).toBeLessThan(fullGlobalTimeoutMs);
    });

    it('selects the families of a run from its optional families input, every family when it is empty', () => {
        const scripts = laneSteps.filter((step) => step.run?.startsWith('npm run ') === true);

        expect(laneAction.inputs.families).toMatchObject({ required: false, default: '' });
        expect(scripts).toHaveLength(2);
        for (const script of scripts) {
            expect(script.env?.RALLAR_BLACK_BOX_ALM_FAMILIES).toBe('${{ inputs.families }}');
        }
    });

    it('uploads nothing itself, since a cancelled composite step skips its remaining steps', () => {
        expect(laneSteps.filter((step) => step.uses === UPLOAD_ARTIFACT)).toEqual([]);
    });
});

describe('ALM conformance lane results action', () => {
    it('uploads both artifacts with the carrier and scope in their names, keeping the output root for seven days', () => {
        const uploads = resultSteps.filter((step) => step.uses === UPLOAD_ARTIFACT);
        const [outputRoot, laneResult] = uploads;

        expect(uploads).toHaveLength(2);
        expect(resultSteps).toEqual(uploads);
        for (const upload of uploads) {
            // The calling job step carries `always()`; a nested condition would not survive a cancelled job anyway.
            expect(upload.if).toBeUndefined();
            expect(upload.with?.['if-no-files-found']).toBe('ignore');
        }
        expect(outputRoot.with?.path).toBe('apps/rallar-black-box/test-results');
        expect(outputRoot.with?.['retention-days']).toBe(7);
        expect(laneResult.with?.path).toBe('apps/rallar-black-box/test-results/alm-lane-result');
        expect(laneResult.with).not.toHaveProperty('retention-days');
    });

    it.each([
        {
            families: '',
            names: ['alm-conformance-lane-ws-smoke-abc123', 'alm-lane-result-ws-smoke-abc123']
        },
        {
            families: 'two-agent,addressed',
            names: [
                'alm-conformance-lane-ws-full-abc123-two-agent,addressed',
                'alm-lane-result-ws-full-abc123-two-agent,addressed'
            ]
        }
    ])('names the artifacts $names, with the families appended only when there are any', ({ families, names }) => {
        const values = {
            'inputs.carrier': 'ws',
            'inputs.scope': families === '' ? 'smoke' : 'full',
            'inputs.families': families,
            'github.sha': 'abc123'
        };

        expect(resultsAction.inputs.families).toMatchObject({ required: false, default: '' });
        expect(resultSteps.map((step) => toEvaluatedWorkflowText(String(step.with?.name), values))).toEqual(names);
    });

    it.each([
        { workflowPath: '.github/workflows/release-gate.yml', jobId: 'alm-smoke' },
        { workflowPath: '.github/workflows/release-gate.yml', jobId: 'alm-full' },
        { workflowPath: '.github/workflows/alm-conformance-observation.yml', jobId: 'alm-conformance-observation' },
        { workflowPath: '.github/workflows/alm-conformance-observation.yml', jobId: 'alm-required-carrier-observation' }
    ])('runs as the job step directly after the lane, even for a cancelled job: $jobId', ({ workflowPath, jobId }) => {
        const steps = readWorkflow(workflowPath).jobs[jobId].steps ?? [];
        const laneStep = steps.findIndex((step) => step.uses === ALM_LANE_ACTION);
        const results = steps[laneStep + 1];

        expect(laneStep).toBeGreaterThan(-1);
        expect(results.uses).toBe(ALM_LANE_RESULTS_ACTION);
        expect(results.if).toBe('${{ always() }}');
        expect(results.with).toEqual(steps[laneStep].with);
    });
});

describe('navigation report observation workflow', () => {
    it('starts the report beside the Branch Release Gate without making its result wait for it', () => {
        const workflow = readWorkflow('.github/workflows/branch-release-gate.yml');
        const report = workflow.jobs['navigation-report-observation'];

        expect(report.uses).toBe(NAVIGATION_WORKFLOW);
        expect(report.with?.candidate_ref).toBe('${{ github.event.pull_request.head.sha }}');
        expect(report.if).toContain('!cancelled()');
        expect(report.if).toContain('outputs.mode == \'broad\'');
        for (const [jobId, job] of Object.entries(workflow.jobs)) {
            expect(toNeeds(job), jobId).not.toContain('navigation-report-observation');
        }
    });

    it('starts the report beside the main deploy without making a deployment wait for it', () => {
        const workflow = readWorkflow('.github/workflows/deploy.yml');
        const report = workflow.jobs['navigation-report-observation'];

        expect(report.uses).toBe(NAVIGATION_WORKFLOW);
        expect(report.with?.candidate_ref).toBe('${{ github.sha }}');
        expect(report.if).toBe('${{ github.event_name != \'workflow_dispatch\' || inputs.skip_release_gate != true }}');
        for (const [jobId, job] of Object.entries(workflow.jobs)) {
            expect(toNeeds(job), jobId).not.toContain('navigation-report-observation');
        }
    });
});

/**
 * Evaluates a job's `if` for one event. Every comparison these conditions make is between values of one type, where
 * the expression language and JavaScript agree; a reference to an absent pull request is never reached.
 */
function isAdmitted(condition: string | undefined, event: AdmissionEvent): boolean {
    const expression = /^\$\{\{([\s\S]+)\}\}$/u.exec(condition ?? '')?.[1];
    if (expression === undefined) {
        throw new Error(`Unsupported condition: ${condition}`);
    }
    return runInNewContext(expression.replace(/needs\.([\w-]+)/gu, 'needs["$1"]'), {
        github: {
            event_name: event.eventName,
            event: event.draft === null ? {} : { pull_request: { draft: event.draft } }
        },
        needs: { 'alm-changes': { outputs: { run_full_scope: event.runFullScope } } },
        cancelled: () => false
    }) === true;
}

/** The names a lane job of the matrix uploads its results under, for one commit. */
function toLaneUploadNames(entry: AlmObservationMatrixEntry, sha: string): readonly string[] {
    const resultsStep = observationLane.steps?.find((step) => step.uses === ALM_LANE_RESULTS_ACTION);
    const inputs = toEvaluatedActionInputs(resultsAction.inputs, resultsStep?.with ?? {}, toAlmObservationMatrixValues(entry));
    return resultSteps.map((step) => toEvaluatedWorkflowText(String(step.with?.name), { ...inputs, 'github.sha': sha }));
}

function readCheckout(job: WorkflowJob): WorkflowStep {
    const checkout = job.steps?.find((step) => step.uses === 'actions/checkout@v7');
    if (checkout === undefined) {
        throw new Error('The job checks out nothing.');
    }
    return checkout;
}

function readWorkflow(relativePath: string): WorkflowDocument {
    return load(readFileSync(path.join(repoRoot, relativePath), 'utf8')) as WorkflowDocument;
}

function readPackageScripts(): Readonly<Record<string, string>> {
    const manifest = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as PackageManifest;
    return manifest.scripts;
}

function readAction(relativePath: string): ActionDocument {
    return load(readFileSync(path.join(repoRoot, relativePath), 'utf8')) as ActionDocument;
}

function toNeeds(job: WorkflowJob): readonly string[] {
    return typeof job.needs === 'string' ? [job.needs] : job.needs ?? [];
}
