import { toError } from '@shared/resilience/to-error.ts';
import { writeFile } from 'node:fs/promises';
import { ApiV1RtcTopologyProofApi } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import type { ManagedClusterProof } from '../run-managed-cluster-proof.mts';
import { ProofDatabaseRelay } from './proof-database-relay.mts';
import { readWsConnectionHolderLossBoundMs } from './read-ws-connection-holder-loss-bound-ms.mts';
import { SESSION_HANDOVER_SCENARIOS } from './session-handover-scenarios.mts';
import { SESSION_OWNERSHIP_PROCESSES } from './session-ownership-proof-socket.mts';
import type { SessionOwnershipScenario } from './session-ownership-scenario.mts';
import { SessionOwnershipTrial } from './session-ownership-trial.mts';
import { SESSION_PROCESS_FAULT_SCENARIOS } from './session-process-fault-scenarios.mts';
import { SESSION_REVOCATION_SCENARIOS } from './session-revocation-scenarios.mts';

/** The partition comes last: it leaves B behind the proof's database relay for the rest of the run. */
const SCENARIOS: readonly SessionOwnershipScenario[] = [
    ...SESSION_HANDOVER_SCENARIOS,
    ...SESSION_REVOCATION_SCENARIOS,
    ...SESSION_PROCESS_FAULT_SCENARIOS
];

export namespace SessionOwnershipClusterScenario {
    export type Input = Pick<ManagedClusterProof.ScenarioInput, 'plans' | 'controls' | 'databaseUrl' | 'artifactDir'>;

    export interface Result extends SessionOwnershipTrial.Evidence {
        readonly scenario: string;
        readonly property: string;
        readonly wallMs: number;
        /** Why the scenario could not be carried out, which judges nothing; `null` when it ran to its end. */
        readonly setupFailure: string | null;
        /** Each way the observations depart from the property; none when it holds or the setup failed. */
        readonly violations: readonly string[];
    }
}

/**
 * States what a session's single connection owner must provide across three API processes: the server closes a
 * socket the session left, a signal never arrives twice, after a handover the session's one current socket takes
 * each signal once, a process that was paused or partitioned past its lease sends nothing more to the socket it
 * held, and a logged-out session receives nothing. A signal sent while a route is uncertain may be dropped.
 * Every scenario is carried out and recorded, a thrown setup failure included; the run fails afterwards, naming
 * each property that did not hold and each scenario that could not be carried out.
 *
 * Lost or reordered ownership notices are not stated here. No process tells another that a session moved, so
 * there is no notice to lose, and the managed faults stop, suspend or cut the database sessions of a whole
 * process: none holds one notice back behind a later one. That needs a seam that holds and releases, per process,
 * the notices the route view will introduce.
 *
 * The partition is not the managed `cut-database-sessions` fault, which terminates the sessions once and does
 * not stop the pool reconnecting; it is a relay of the proof's own between B and PostgreSQL that refuses B until restored.
 */
export class SessionOwnershipClusterScenario {
    readonly #input: SessionOwnershipClusterScenario.Input;
    readonly #api = new ApiV1RtcTopologyProofApi({
        alice: { username: 'alice', password: 'secret' },
        bob: { username: 'bob', password: 'secret' },
        admin: { username: 'admin', password: 'admin' }
    });

    constructor(input: SessionOwnershipClusterScenario.Input) {
        this.#input = input;
    }

    async run(): Promise<void> {
        const databaseRelay = await ProofDatabaseRelay.open(this.#input.databaseUrl);
        const holderLossBoundMs = await readWsConnectionHolderLossBoundMs();
        const results: SessionOwnershipClusterScenario.Result[] = [];
        try {
            for (const scenario of SCENARIOS) {
                const { plans, controls } = this.#input;
                const trial = new SessionOwnershipTrial({
                    scenario: scenario.name,
                    api: this.#api,
                    plans,
                    controls,
                    databaseRelay,
                    holderLossBoundMs
                });
                results.push(await judgeScenario(scenario, trial));
                console.log(`${toVerdict(results.at(-1)!)}: ${scenario.name}: ${scenario.property}`);
            }
        }
        finally {
            await this.#writeEvidence(results);
            await databaseRelay.close();
        }
        const failures = results.filter((result) => toVerdict(result) !== 'PASS');
        if (failures.length > 0) {
            throw new Error(toFailureReport(failures, results.length));
        }
    }

    async #writeEvidence(results: readonly SessionOwnershipClusterScenario.Result[]): Promise<void> {
        const processes = this.#input.plans.map((plan, index) => ({
            process: SESSION_OWNERSHIP_PROCESSES[index],
            port: plan.port
        }));
        const status = results.every((result) => toVerdict(result) === 'PASS') ? 'passed' : 'failed';
        await writeFile(
            `${this.#input.artifactDir}/session-ownership-cluster-proof.json`,
            JSON.stringify({ status, processes, results }, null, 2)
        );
    }
}

/**
 * Carries one scenario out; whatever it throws becomes its recorded setup failure, so the next still runs. The
 * evidence is read once the scenario ended and before its sockets are released.
 */
async function judgeScenario(
    scenario: SessionOwnershipScenario,
    trial: SessionOwnershipTrial
): Promise<SessionOwnershipClusterScenario.Result> {
    const startedAtEpochMs = Date.now();
    let violations: readonly string[] = [];
    let setupFailure: string | null = null;
    try {
        violations = await scenario.prove(trial);
    }
    catch (error) {
        setupFailure = toError(error).message;
    }
    const evidence = trial.toEvidence();
    await trial.release();
    return {
        scenario: scenario.name,
        property: scenario.property,
        wallMs: Date.now() - startedAtEpochMs,
        ...evidence,
        setupFailure,
        violations
    };
}

function toVerdict(result: SessionOwnershipClusterScenario.Result): 'PASS' | 'FAIL' | 'SETUP FAILED' {
    if (result.setupFailure !== null) {
        return 'SETUP FAILED';
    }
    return result.violations.length === 0 ? 'PASS' : 'FAIL';
}

function toFailureReport(failures: readonly SessionOwnershipClusterScenario.Result[], scenarioCount: number): string {
    return [
        `${failures.length} of ${scenarioCount} session ownership scenarios did not pass:`,
        ...failures.flatMap((failure) =>
            failure.setupFailure === null
                ? failure.violations.map((violation) => `  ${failure.scenario}: property violated: ${violation}`)
                : [`  ${failure.scenario}: setup failed, nothing judged: ${failure.setupFailure}`]
        )
    ].join('\n');
}
