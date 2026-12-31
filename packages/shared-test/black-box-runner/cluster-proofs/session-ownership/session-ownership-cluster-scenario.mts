import { toError } from '@shared/resilience/to-error.ts';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { ApiV1RtcTopologyProofApi } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import { ManagedAdminRealtimeReader } from '../replica-link/managed-admin-realtime-reader.mts';
import type { ManagedClusterProof } from '../run-managed-cluster-proof.mts';
import { readWsConnectionHolderLossBoundMs } from './read-ws-connection-holder-loss-bound-ms.mts';
import { ProofDatabaseRelay } from './relays/proof-database-relay.mts';
import { ProofLinkRelay } from './relays/proof-link-relay.mts';
import { SESSION_HANDOVER_SCENARIOS } from './session-handover-scenarios.mts';
import { SESSION_LINKED_NOTICE_SCENARIOS } from './session-linked-notice-scenarios.mts';
import { SessionOwnershipProofPostgres } from './session-ownership-proof-postgres.mts';
import { SESSION_OWNERSHIP_PROCESSES } from './session-ownership-proof-socket.mts';
import type { SessionOwnershipScenario } from './session-ownership-scenario.mts';
import { SessionOwnershipTrial } from './session-ownership-trial.mts';
import { SESSION_PROCESS_FAULT_SCENARIOS } from './session-process-fault-scenarios.mts';
import { SESSION_RECOVERY_SCENARIOS } from './session-recovery-scenarios.mts';
import { SESSION_REVOCATION_SCENARIOS } from './session-revocation-scenarios.mts';
import { SessionRouteClaimLog } from './session-route-claim-log.mts';

const SCENARIOS: readonly SessionOwnershipScenario[] = [
    ...SESSION_HANDOVER_SCENARIOS,
    ...SESSION_REVOCATION_SCENARIOS,
    ...SESSION_PROCESS_FAULT_SCENARIOS,
    ...SESSION_RECOVERY_SCENARIOS,
    ...SESSION_LINKED_NOTICE_SCENARIOS
];

/**
 * Unset, every scenario is carried out. Names, comma-separated, carry out those: for repeating one by hand. The one
 * word `short` carries out each that waits out no loss bound: the PostgreSQL proof lane's share.
 */
const SCENARIO_FILTER_VARIABLE = 'SESSION_OWNERSHIP_SCENARIOS';
const SHORT_SCENARIOS_FILTER = 'short';

export namespace SessionOwnershipClusterScenario {
    export interface Result extends SessionOwnershipTrial.Evidence {
        readonly scenario: string;
        readonly property: string;
        readonly wallMs: number;
        /** Why the scenario could not be carried out or the cluster given back; `null` when both went to their end. */
        readonly setupFailure: string | null;
        /** Each way the observations depart from the property; none when it holds or nothing was judged. */
        readonly violations: readonly string[];
    }
}

/**
 * States what a session's single connection owner must provide across three API processes: the server closes a
 * socket the session left, a message never arrives twice, after a handover the session's one current socket takes
 * each message once, a process that was paused or partitioned past its lease sends nothing more to the socket it
 * held, and a logged-out session's sockets are closed. A message sent while a route is uncertain may be dropped.
 * A socket the session left that stays open untold takes no client-state frame of its newer connection (D1154).
 * Every scenario is carried out and recorded, a thrown setup failure included; the run fails afterwards, naming
 * each property that did not hold and each scenario that could not be carried out or is missing from the results.
 * The logout properties are the logout ruling D1141: the process that served the logout delivers nothing to the
 * session's socket after its 200, and a peer nothing after the socket's logout frame.
 *
 * Every process runs the queue workers, as in production. With them on A alone, a paused process resumed past its
 * lease stops within milliseconds and writes nothing, which hides what it writes when it holds work.
 *
 * Lost and late ownership notices are the relay's doing too: it knows the connection a process listens on, and refuses
 * it or holds it back while the process's queries go on. The notices go over the replica links as well (D1420), so a
 * second relay breaks those of B with them, and only the scenarios of the linked notices have the links up while the
 * database's notices fail. Copies of a notice that come late, twice, in another order or never are stated by the unit
 * tests of the session route.
 *
 * The partition is not the managed `cut-database-sessions` fault, which terminates the sessions once and does
 * not stop the pool reconnecting; it is a relay of the proof's own between B and PostgreSQL that refuses B until restored.
 */
export class SessionOwnershipClusterScenario {
    readonly #input: ManagedClusterProof.ScenarioInput;
    readonly #api = new ApiV1RtcTopologyProofApi({
        alice: { username: 'alice', password: 'secret' },
        bob: { username: 'bob', password: 'secret' },
        admin: { username: 'admin', password: 'admin' }
    });

    constructor(input: ManagedClusterProof.ScenarioInput) {
        this.#input = input;
    }

    async run(): Promise<void> {
        const scenarios = resolveScenarios(process.env[SCENARIO_FILTER_VARIABLE]);
        const results: SessionOwnershipClusterScenario.Result[] = [];
        const linkRelay = await ProofLinkRelay.open(
            this.#input.plans.map((plan) => plan.env.RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS!)
        );
        const databaseRelay = await ProofDatabaseRelay.open(
            this.#input.databaseUrl,
            () => linkRelay.createAddressRewrite()
        );
        const realtime = new ManagedAdminRealtimeReader();
        const database = new SessionOwnershipProofPostgres(this.#input.databaseUrl);
        const claims = await SessionRouteClaimLog.open(this.#input.databaseUrl);
        try {
            const holderLossBoundMs = await readWsConnectionHolderLossBoundMs();
            for (const scenario of scenarios) {
                const { plans, controls } = this.#input;
                const trial = new SessionOwnershipTrial({
                    scenario: scenario.name,
                    api: this.#api,
                    database,
                    claims,
                    plans,
                    controls,
                    databaseRelay,
                    linkRelay,
                    realtime,
                    holderLossBoundMs
                });
                const result = await judgeScenario(scenario, trial);
                results.push(result);
                console.log(`${toVerdict(result)}: ${scenario.name}: ${scenario.property}`);
            }
        }
        finally {
            await this.#writeEvidence(scenarios, results)
                .finally(() =>
                    Promise.all([databaseRelay.close(), linkRelay.close(), database.close(), claims.close()])
                );
        }
        const whole = scenarios.length === SCENARIOS.length;
        const filterNotice = `FILTERED RUN: ${scenarios.length} of ${SCENARIOS.length} scenarios; not the whole proof.`;
        const report = toFailureReport(scenarios, results);
        if (report !== null) {
            throw new Error(whole ? report : `${filterNotice}\n${report}`);
        }
        console.log(
            whole ? 'PASS: a session has one owning socket across handover, process fault and logout.' : filterNotice
        );
    }

    async #writeEvidence(
        scenarios: readonly SessionOwnershipScenario[],
        results: readonly SessionOwnershipClusterScenario.Result[]
    ): Promise<void> {
        const processes = this.#input.plans.map((plan, index) => ({
            process: SESSION_OWNERSHIP_PROCESSES[index],
            port: plan.port
        }));
        const expectedScenarios = scenarios.map((scenario) => scenario.name);
        const filtered = scenarios.length < SCENARIOS.length;
        const status = toFailureReport(scenarios, results) === null ? 'passed' : 'failed';
        await writeFile(
            `${this.#input.artifactDir}/session-ownership-cluster-proof.json`,
            JSON.stringify({ status, filtered, processes, expectedScenarios, results }, null, 2)
        );
    }
}

/** The scenarios a filter selects, in the proof's order; a name the proof does not have is a mistake in the filter. */
function resolveScenarios(filter: string | undefined): readonly SessionOwnershipScenario[] {
    if (filter === undefined || filter.trim() === '') {
        return SCENARIOS;
    }
    if (filter.trim() === SHORT_SCENARIOS_FILTER) {
        return SCENARIOS.filter((scenario) => !scenario.waitsOutLossBound);
    }
    const names = filter.split(',').map((name) => name.trim());
    const unrecognized = names.filter((name) => SCENARIOS.every((scenario) => scenario.name !== name));
    assert.deepEqual(
        unrecognized,
        [],
        `${SCENARIO_FILTER_VARIABLE} is ${SHORT_SCENARIOS_FILTER} or names only scenarios of the proof`
    );
    return SCENARIOS.filter((scenario) => names.includes(scenario.name));
}

/**
 * Carries one scenario out; whatever it throws becomes its recorded setup failure, so the next still runs. The
 * evidence is read once the scenario ended and before its sockets are released. A cluster that could not be given
 * back whole is a setup failure of the scenario that left it so.
 */
async function judgeScenario(
    scenario: SessionOwnershipScenario,
    trial: SessionOwnershipTrial
): Promise<SessionOwnershipClusterScenario.Result> {
    const startedAtEpochMs = Date.now();
    const failures: string[] = [];
    const violations = await scenario.prove(trial).catch((error) => {
        failures.push(toError(error).message);
        return [];
    });
    const evidence = trial.toEvidence();
    await trial.release().catch((error) => {
        failures.push(`the cluster was not given back whole: ${toError(error).message}`);
    });
    return {
        scenario: scenario.name,
        property: scenario.property,
        wallMs: Date.now() - startedAtEpochMs,
        ...evidence,
        setupFailure: failures.length === 0 ? null : failures.join('; '),
        violations
    };
}

type Verdict = 'PASS' | 'PASS, PART NOT EXERCISED' | 'FAIL' | 'SETUP FAILED';

function toVerdict(result: SessionOwnershipClusterScenario.Result): Verdict {
    if (result.violations.length > 0) {
        return 'FAIL';
    }
    if (result.setupFailure !== null) {
        return 'SETUP FAILED';
    }
    return result.notExercised.length === 0 ? 'PASS' : 'PASS, PART NOT EXERCISED';
}

/**
 * Names each property that did not hold, each scenario that could not be carried out or is missing from the
 * results, and each part that was not exercised; `null` when no scenario failed. A part not exercised is named
 * and fails nothing.
 */
function toFailureReport(
    scenarios: readonly SessionOwnershipScenario[],
    results: readonly SessionOwnershipClusterScenario.Result[]
): string | null {
    const missing = scenarios.filter((scenario) => results.every((result) => result.scenario !== scenario.name));
    const failures = results.filter((result) => result.violations.length > 0 || result.setupFailure !== null);
    if (missing.length + failures.length === 0) {
        return null;
    }
    return [
        `${missing.length + failures.length} of ${scenarios.length} session ownership scenarios did not pass:`,
        ...missing.map((scenario) => `  ${scenario.name}: not carried out, nothing judged`),
        ...results.flatMap((result) => [
            ...result.violations.map((violation) => `  ${result.scenario}: property violated: ${violation}`),
            ...(result.setupFailure === null ? [] : [`  ${result.scenario}: setup failed: ${result.setupFailure}`]),
            ...result.notExercised.map((part) => `  ${result.scenario}: not exercised: ${part}`)
        ])
    ].join('\n');
}
