import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

import {
    decodeWsOutboxProvenance,
    type WsOutboxProvenance
} from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import {
    parseApiV1BlackBoxArgs,
    toApiV1BlackBoxEnvironment,
    toApiV1ServerCommand,
    toManagedApiServerPlans
} from '../api-v1-black-box-run.mts';
import { managedApiDiagnosticSecrets, waitForManagedApiReady } from '../managed-api/api-v1-managed-api-readiness.mts';
import { withManagedPostgresRunDatabase } from '../managed-api/api-v1-managed-postgres-run-database.mts';
import { startManagedApiServer, stopManagedApiServer } from '../managed-api/api-v1-managed-process-lifecycle.mts';
import { withManagedApiServerPlans, type ManagedApiServerPlan } from '../managed-api/with-managed-api-server-plans.mts';
import { ApiV1RtcTopologyProofApi, type ProofSession } from '../topology-replay/api-v1-rtc-topology-proof-api.mts';
import {
    PlainClusterProofSocket,
    writeClusterProofSocketTarget,
    type ClusterProofSocket
} from './cluster-proof-socket.mts';

interface LogoutClusterScenario {
    readonly plans: readonly ManagedApiServerPlan[];
    readonly databaseUrl: string;
    readonly artifactDir: string;
}

/** A value and when the proof saw it arrive. */
interface Arrival<Value> {
    readonly value: Value;
    readonly arrivedAtMs: number;
}

interface LogoutScene {
    readonly recipient: ProofSession;
    readonly target: PlainClusterProofSocket;
    readonly unrelated: PlainClusterProofSocket;
}

/** What the recipient's socket on process B received, timed from the logout's HTTP 200 on process A. */
interface PeerLogoutObservation {
    readonly frame: ALMessage;
    readonly answerToFrameMs: number;
    readonly answerToCloseMs: number;
}

interface LogoutEvidence {
    readonly requestId: string;
    readonly proof: WsOutboxProvenance;
    readonly observation: PeerLogoutObservation;
    readonly receiverCloses: readonly ClusterProofSocket.Close[];
}

/** How long process B has to deliver the logout notice and to close the socket, and each socket to open. */
const LOGOUT_PROOF_TIMEOUT_MS = 10_000;
/** How long the outsider's socket is watched after the recipient's closed. */
const OUTSIDER_WATCH_MS = 500;

async function runLogoutClusterProof(): Promise<void> {
    const options = parseApiV1BlackBoxArgs(process.argv.slice(2));
    assert.ok(options.backend === 'postgres' && options.secondaryPort && options.tertiaryPort && !options.recipesOnly);
    const environment = toApiV1BlackBoxEnvironment(options, process.env);
    const artifactDir = resolve(options.artifactDir, environment.RALLAR_BB_EXECUTION_TOKEN!);
    const repoRootPath = fileURLToPath(new URL('../../../../', import.meta.url));
    await mkdir(artifactDir, { recursive: true });
    await withManagedPostgresRunDatabase(environment.DATABASE_URL!, options.runId, async (databaseUrl) => {
        const env = { ...environment, DATABASE_URL: databaseUrl };
        const migration = Bun.spawn({
            cmd: ['npm', 'run', 'db:migrate'],
            cwd: repoRootPath,
            env,
            stdout: 'ignore',
            stderr: 'inherit'
        });
        assert.deepEqual(await migration.exited, 0);
        const plans = toManagedApiServerPlans(options, env, artifactDir).map((plan, index) => ({
            ...plan,
            env: { ...plan.env, RALLAR_API_QUEUE_WORKERS: index === 0 ? 'enabled' : 'disabled' }
        }));
        await withManagedApiServerPlans({
            plans,
            serverCommand: toApiV1ServerCommand(options),
            repoRootPath,
            artifactDir
        }, {
            writeEmptyLogFile: (path) => writeFile(path, ''),
            startServer: startManagedApiServer,
            waitForReady: waitForManagedApiReady,
            toDiagnosticSecrets: managedApiDiagnosticSecrets,
            runRecipes: () => assertLogoutClusterDelivery({ plans, databaseUrl, artifactDir }),
            verifyFairness: async () => {},
            stopServer: stopManagedApiServer
        });
    });
    console.log(
        `PASS: auth logout A -> B, notice then server close; unrelated C remains open. Artifacts: ${artifactDir}`
    );
}

async function assertLogoutClusterDelivery(scenario: LogoutClusterScenario): Promise<void> {
    const scene = await openLogoutScene(scenario);
    const { recipient, target, unrelated } = scene;
    const requestId = `auth-logout-proof-${crypto.randomUUID()}`;
    try {
        const observation = await observePeerLogout(scenario, scene, requestId);
        const { frame } = observation;
        assert.deepEqual(frame.targets, { mode: 'unicast', toPeerId: recipient.sessionId });
        assert.deepEqual(JSON.parse(frame.payload.resource), {
            sessionId: recipient.sessionId,
            closeCode: 1000,
            reason: 'auth-logout'
        });
        assert.deepEqual(target.closes, [{ code: 1000, reason: 'auth-logout' }]);
        assert.ok(observation.answerToFrameMs <= observation.answerToCloseMs, 'B receives the notice before the close');
        const proof = await readLogoutProof(scenario.databaseUrl, requestId);
        assert.deepEqual(proof.messageId, frame.id.msgId);
        if (proof.target.kind !== 'exact-invalidated-session') {
            throw new Error(`Expected exact invalidated session proof, got ${proof.target.kind}`);
        }
        assert.deepEqual(proof.target.admittedAudience, [recipient.sessionId]);
        await new Promise((resolve) => setTimeout(resolve, OUTSIDER_WATCH_MS));
        assert.deepEqual(target.frames.filter((value) => value.id.msgId === frame.id.msgId).length, 1);
        assert.deepEqual(unrelated.frames.filter((value) => value.route.topicId === 'auth.session.logout'), []);
        unrelated.assertOpen();
        await writeLogoutEvidence(scenario, { requestId, proof, observation, receiverCloses: target.closes });
    }
    finally {
        target.close();
        unrelated.close();
    }
}

/** alice's session with its socket on process B, and bob's with its socket on process C; both log in on process A. */
async function openLogoutScene(scenario: LogoutClusterScenario): Promise<LogoutScene> {
    const [primary, secondary, tertiary] = scenario.plans;
    assert.ok(primary && secondary && tertiary);
    const api = new ApiV1RtcTopologyProofApi({
        alice: { username: 'alice', password: 'secret' },
        bob: { username: 'bob', password: 'secret' },
        admin: { username: 'admin', password: 'admin' }
    });
    const recipient = await api.login({
        label: 'recipient-B',
        principal: 'alice',
        apiBaseUrl: primary.baseUrl,
        wsBaseUrl: secondary.baseUrl.replace(/^http/, 'ws')
    });
    const outsider = await api.login({
        label: 'outsider-C',
        principal: 'bob',
        apiBaseUrl: primary.baseUrl,
        wsBaseUrl: tertiary.baseUrl.replace(/^http/, 'ws')
    });
    const target = await openLogoutProofSocket(api, recipient);
    const unrelated = await openLogoutProofSocket(api, outsider);
    unrelated.assertOpen();
    return { recipient, target, unrelated };
}

/**
 * Logs the recipient out on process A and waits for the notice and then the close on its socket on process B. The
 * proof closes nothing meanwhile, so the close it records is the server's. Both delays are measured, not bounded:
 * the socket's timeout is the only limit on either.
 */
async function observePeerLogout(
    scenario: LogoutClusterScenario,
    scene: LogoutScene,
    requestId: string
): Promise<PeerLogoutObservation> {
    const { recipient, target } = scene;
    const [answeredAtMs, frameAt, closeAt] = await Promise.all([
        writeLogout(scenario.plans[0]!.baseUrl, recipient, requestId),
        target.waitForFrame((frame) => frame.route.topicId === 'auth.session.logout').then(toArrival),
        target.waitForClose().then(toArrival)
    ]);
    const observation = {
        frame: frameAt.value,
        answerToFrameMs: frameAt.arrivedAtMs - answeredAtMs,
        answerToCloseMs: closeAt.arrivedAtMs - answeredAtMs
    };
    console.log(
        `auth logout on A: 200 -> notice on B ${observation.answerToFrameMs.toFixed(1)} ms, ` +
            `200 -> close on B ${observation.answerToCloseMs.toFixed(1)} ms`
    );
    return observation;
}

/** Answers when the logout's HTTP 200 arrived. */
async function writeLogout(apiBaseUrl: string, session: ProofSession, requestId: string): Promise<number> {
    const response = await fetch(`${apiBaseUrl}${toApiMutationRequestPath('/api/auth/logout', requestId)}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.accessToken}`, 'x-client-id': session.clientId }
    });
    const answeredAtMs = performance.now();
    assert.deepEqual(response.status, 200);
    assert.deepEqual(await response.json(), { loggedOut: true });
    return answeredAtMs;
}

function toArrival<Value>(value: Value): Arrival<Value> {
    return { value, arrivedAtMs: performance.now() };
}

async function writeLogoutEvidence(scenario: LogoutClusterScenario, evidence: LogoutEvidence): Promise<void> {
    const { requestId, proof, observation, receiverCloses } = evidence;
    await writeFile(
        `${scenario.artifactDir}/auth-logout-cluster-proof.json`,
        JSON.stringify(
            {
                producer: 'A',
                receiver: 'B',
                outsider: 'C',
                requestId,
                messageId: proof.messageId,
                target: proof.target,
                receiverCloses,
                logoutAnswerToNoticeMs: observation.answerToFrameMs,
                logoutAnswerToCloseMs: observation.answerToCloseMs,
                queueWorkers: scenario.plans.map((plan) => plan.env.RALLAR_API_QUEUE_WORKERS)
            },
            null,
            2
        ),
        'utf8'
    );
}

async function openLogoutProofSocket(
    api: ApiV1RtcTopologyProofApi,
    session: ProofSession
): Promise<PlainClusterProofSocket> {
    return await PlainClusterProofSocket.open(
        await writeClusterProofSocketTarget({
            api,
            session,
            scope: { applicationId: 'logout-proof', workspaceId: 'workspace' }
        }),
        {
            label: session.label,
            closeReason: 'proof-complete',
            timeoutMs: LOGOUT_PROOF_TIMEOUT_MS,
            now: () => Date.now()
        }
    );
}

async function readLogoutProof(databaseUrl: string, requestId: string): Promise<WsOutboxProvenance> {
    const sql = postgres(databaseUrl, { max: 1 });
    try {
        const rows = await sql<{ proof: string; }[]>`
            select proof.store_value as proof from resource_inbox outbox join runtime_state_store proof
            on proof.store_namespace = 'ws-outbox-provenance'
            and proof.store_value::jsonb->>'messageId' = outbox.ri_resource::jsonb->'id'->>'msgId'
            where outbox.ri_type_id = 'WS_OUTBOX' and outbox.ri_resource::jsonb->'route'->>'topicId' = 'auth.session.logout'
            and outbox.ri_resource::jsonb->'route'->>'resourceId' = ${requestId}
        `;
        assert.deepEqual(rows.length, 1, 'Exactly one committed logout row and proof');
        return decodeWsOutboxProvenance(JSON.parse(rows[0]!.proof));
    }
    finally {
        await sql.end();
    }
}

if (import.meta.main) {
    await runLogoutClusterProof();
}
