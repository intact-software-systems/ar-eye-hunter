import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

import {
    decodeWsOutboxProvenance,
    type WsOutboxProvenance
} from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { isGroupCausalRevisionAtOrAfter } from '@shared/api/group-client-views.ts';
import { validateGroupStateDeltaEnvelope } from '@shared/api/group-state-delta.ts';
import type { GroupStateCausalRevision } from '@shared/api/group-types.ts';
import { API_CREATE_WS_PATH, toApiWsUrl } from '@shared/websocket/to-api-ws-url.ts';

import {
    parseApiV1BlackBoxArgs,
    toApiV1BlackBoxEnvironment,
    toApiV1ServerCommand,
    toManagedApiServerPlans,
    type ApiV1BlackBoxOptions
} from '../api-v1-black-box-run.mts';
import { createDefaultRunDependencies } from '../execution/black-box-scenario-context.ts';
import {
    closeWs,
    openWs,
    type LocalWsContext
} from '../execution/local-websocket-session.ts';
import {
    managedApiDiagnosticSecrets,
    waitForManagedApiReady
} from '../managed-api/api-v1-managed-api-readiness.mts';
import { withManagedPostgresRunDatabase } from '../managed-api/api-v1-managed-postgres-run-database.mts';
import { startManagedApiServer, stopManagedApiServer } from '../managed-api/api-v1-managed-process-lifecycle.mts';
import { configureManagedReplicaLinks } from '../managed-api/create-managed-replica-link-environment.mts';
import {
    withManagedApiServerPlans,
    type ManagedApiServerPlan
} from '../managed-api/with-managed-api-server-plans.mts';
import { verifyApiV1FairnessProof } from '../state-write-evidence/api-v1-fairness-proof.ts';
import {
    ApiV1RtcTopologyProofApi,
    type ProofGroupInput,
    type ProofSession
} from '../topology-replay/api-v1-rtc-topology-proof-api.mts';
import {
    waitForWsMessage,
    waitForWsMessageAbsence,
    type WsInteraction
} from '../ws/ws-wait-expectations.ts';

interface GroupDeltaClusterRun {
    readonly options: ApiV1BlackBoxOptions;
    readonly environment: Record<string, string>;
    readonly artifactDir: string;
    readonly repoRoot: string;
}

interface GroupDeltaClusterScenario {
    readonly databaseUrl: string;
    readonly artifactDir: string;
    readonly plans: readonly ManagedApiServerPlan[];
}

interface GroupDeltaClusterActors {
    readonly api: ApiV1RtcTopologyProofApi;
    readonly recipient: ProofSession;
    readonly outsider: ProofSession;
    readonly group: ProofGroupInput;
}

interface GroupDeltaProofRow {
    readonly proof: string;
}

interface GroupDeltaClusterEvidence {
    readonly producer: 'A';
    readonly receiver: 'B';
    readonly outsider: 'C';
    readonly queueWorkers: readonly string[];
    readonly requestId: string;
    readonly messageId: string;
    readonly target: WsOutboxProvenance['target'];
    readonly ports: readonly number[];
}

async function runGroupDeltaClusterProof(): Promise<void> {
    const options = parseApiV1BlackBoxArgs(process.argv.slice(2));
    if (options.backend !== 'postgres' || !options.secondaryPort || !options.tertiaryPort || options.recipesOnly) {
        throw new Error('Group delta proof requires a managed three-process PostgreSQL cluster.');
    }
    const environment = toApiV1BlackBoxEnvironment(options, process.env);
    const run: GroupDeltaClusterRun = {
        options,
        environment,
        artifactDir: resolve(options.artifactDir, environment.RALLAR_BB_EXECUTION_TOKEN!),
        repoRoot: fileURLToPath(new URL('../../../../', import.meta.url))
    };
    await mkdir(run.artifactDir, { recursive: true });
    await withManagedPostgresRunDatabase(environment.DATABASE_URL!, options.runId, async (databaseUrl) => {
        await runGroupDeltaClusterInDatabase(run, databaseUrl);
    });
    console.log(`Group delta proof artifacts: ${run.artifactDir}`);
}

async function runGroupDeltaClusterInDatabase(run: GroupDeltaClusterRun, databaseUrl: string): Promise<void> {
    const environment = { ...run.environment, DATABASE_URL: databaseUrl };
    const migration = Bun.spawn({
        cmd: ['npm', 'run', 'db:migrate'],
        cwd: run.repoRoot,
        env: environment,
        stdout: 'ignore',
        stderr: 'inherit'
    });
    assert.deepEqual(await migration.exited, 0, 'Fresh proof database migration');
    const basePlans = configureManagedReplicaLinks(
        toManagedApiServerPlans(run.options, environment, run.artifactDir),
        run.artifactDir,
        environment
    );
    const plans = basePlans.map((plan, index) => ({
        ...plan,
        env: { ...plan.env, RALLAR_API_QUEUE_WORKERS: index === 0 ? 'enabled' : 'disabled' }
    }));
    await withManagedApiServerPlans({
        plans,
        serverCommand: toApiV1ServerCommand(run.options),
        repoRootPath: run.repoRoot,
        artifactDir: run.artifactDir
    }, {
        writeEmptyLogFile: (path) => writeFile(path, ''),
        startServer: startManagedApiServer,
        waitForReady: waitForManagedApiReady,
        toDiagnosticSecrets: managedApiDiagnosticSecrets,
        runRecipes: () => assertGroupDeltaCrossProcessDelivery({ databaseUrl, artifactDir: run.artifactDir, plans }),
        verifyFairness: async (artifactDir, logPaths) => {
            await verifyApiV1FairnessProof(artifactDir, logPaths);
        },
        stopServer: stopManagedApiServer
    });
}

async function writeGroupDeltaClusterFixture(plans: readonly ManagedApiServerPlan[]): Promise<GroupDeltaClusterActors> {
    const [primary, secondary, tertiary] = plans;
    if (!primary || !secondary || !tertiary || plans.length !== 3) {
        throw new Error('Group delta proof requires exactly three API processes.');
    }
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
    const proofId = `group-delta-${crypto.randomUUID()}`;
    const group: ProofGroupInput = { proofId, applicationId: proofId, workspaceId: 'workspace', groupId: 'room' };
    await api.createGroup({ ...group, owner: recipient });
    await api.connectPresence({ ...group, actor: recipient });
    return { api, recipient, outsider, group };
}

async function assertGroupDeltaCrossProcessDelivery(scenario: GroupDeltaClusterScenario): Promise<void> {
    const actors = await writeGroupDeltaClusterFixture(scenario.plans);
    const context: LocalWsContext = {
        dependencies: createDefaultRunDependencies(),
        wsConnections: {},
        wsMessages: {},
        wsCloseEvents: {}
    };
    try {
        await openGroupDeltaSocket(actors, actors.recipient, context);
        await openGroupDeltaSocket(actors, actors.outsider, context);
        const outsiderSocket = context.wsConnections[actors.outsider.label];
        assert.deepEqual(outsiderSocket?.readyState, WebSocket.OPEN, 'C must be open before the mutation');
        assert.deepEqual(
            context.wsCloseEvents[actors.outsider.label] ?? [],
            [],
            'C must not have closed before the mutation'
        );
        const evidence = await writeGroupDeltaAndAssertDelivery(actors, context, scenario);
        assert.ok(
            context.wsConnections[actors.outsider.label] === outsiderSocket,
            'The same C socket must survive the mutation and absence window'
        );
        assert.deepEqual(outsiderSocket?.readyState, WebSocket.OPEN, 'C must remain open through the absence window');
        assert.deepEqual(
            context.wsCloseEvents[actors.outsider.label] ?? [],
            [],
            'C must have no close event through the absence window'
        );
        await writeFile(
            `${scenario.artifactDir}/group-delta-cluster-proof.json`,
            JSON.stringify(evidence, null, 2),
            'utf8'
        );
    }
    finally {
        for (const connection of Object.keys(context.wsConnections)) {
            const interaction = { request: { connection, code: 1000, reason: 'proof-complete' } };
            await closeWs(interaction, { interaction }, context);
        }
    }
}

async function writeGroupDeltaAndAssertDelivery(
    actors: GroupDeltaClusterActors,
    context: LocalWsContext,
    scenario: GroupDeltaClusterScenario
): Promise<GroupDeltaClusterEvidence> {
    const revision = await actors.api.updateDescription({ ...actors.group, actor: actors.recipient, phase: 'live-a' });
    const requestId = `${actors.group.proofId}-live-a-description`;
    const { applicationId, workspaceId, groupId } = actors.group;
    const expected = {
        route: { topicId: 'group-state.event' },
        targets: { groupRef: { applicationId, workspaceId, groupId } },
        payload: {
            resource: {
                event: { requestId },
                audienceSessionIds: [actors.recipient.sessionId]
            }
        }
    };
    const interaction: WsInteraction = {
        request: { connection: actors.recipient.label },
        response: { withinMs: 10_000, decodeJsonPaths: ['payload.resource'], message: expected }
    };
    const delivery = await waitForWsMessage({ interaction, config: { interaction }, context });
    assert.deepEqual(delivery.status, 'SUCCESS', 'Process B must receive the delta caused by the mutation on A');
    const proof = await readGroupDeltaProof(scenario.databaseUrl, requestId);
    assert.deepEqual(proof.target, {
        kind: 'scoped-room-broadcast',
        groupRef: { applicationId, workspaceId, groupId },
        admittedAudience: [actors.recipient.sessionId]
    });
    const received = context.wsMessages[actors.recipient.label]!.map((frame) => decodeALMessageValue(frame.data))
        .find((message) => message.right?.id.msgId === proof.messageId)?.right;
    assert.ok(received, 'The received frame must be the committed proved row');
    assertGroupDeltaReportsUpdate(
        received.payload.resource,
        revision,
        await actors.api.readGroupCausalRevision(actors.group, actors.recipient)
    );
    const excluded: WsInteraction = {
        request: { connection: actors.outsider.label },
        response: { withinMs: 500, decodeJsonPaths: ['payload.resource'], absent: expected }
    };
    assert.deepEqual(
        (await waitForWsMessageAbsence({ interaction: excluded, config: { interaction: excluded }, context })).status,
        'SUCCESS'
    );
    return {
        producer: 'A',
        receiver: 'B',
        outsider: 'C',
        queueWorkers: scenario.plans.map((plan) => plan.env.RALLAR_API_QUEUE_WORKERS!),
        requestId,
        messageId: proof.messageId,
        target: proof.target,
        ports: scenario.plans.map((plan) => plan.port)
    };
}

/**
 * The event carries the revision the update was answered with. The resulting revision labels the snapshot the delta
 * was built from, which a layout publication can move past that answer (D1297), but never past the room's own revision.
 */
function assertGroupDeltaReportsUpdate(
    resource: string,
    answered: GroupStateCausalRevision,
    current: GroupStateCausalRevision
): void {
    const delta = JSON.parse(resource);
    validateGroupStateDeltaEnvelope(delta);
    const { event, group, resultingCausalRevision: resulting } = delta;
    assert.deepEqual(
        event.causalRevision,
        answered,
        'The delta event must carry the revision the update was answered with'
    );
    assert.ok(isGroupCausalRevisionAtOrAfter(resulting, answered), 'The delta state must not be older than the update');
    assert.ok(isGroupCausalRevisionAtOrAfter(current, resulting), 'The delta state must not be ahead of the room');
    assert.deepEqual(group.description, 'RTC topology replay live-a', 'The delta state must hold the update');
}

async function openGroupDeltaSocket(
    actors: GroupDeltaClusterActors,
    session: ProofSession,
    context: LocalWsContext
): Promise<void> {
    const ticket = await actors.api.issueWebSocketTicket(session);
    const scope = { applicationId: actors.group.applicationId, workspaceId: actors.group.workspaceId };
    const interaction: WsInteraction = {
        request: {
            connection: session.label,
            url: toApiWsUrl({
                wsBaseUrl: session.wsBaseUrl,
                createWsPath: API_CREATE_WS_PATH,
                sessionId: session.sessionId,
                ticket,
                scope
            }),
            snapshotScope: scope
        }
    };
    assert.deepEqual(
        (await openWs(interaction, { interaction }, context)).status,
        'SUCCESS',
        `${session.label} authenticated socket`
    );
}

async function readGroupDeltaProof(databaseUrl: string, requestId: string): Promise<WsOutboxProvenance> {
    const sql = postgres(databaseUrl, { max: 1 });
    try {
        const rows = await sql<GroupDeltaProofRow[]>`
            select proof.store_value as proof
            from resource_inbox outbox join runtime_state_store proof
              on proof.store_namespace = 'ws-outbox-provenance'
              and proof.store_value::jsonb->>'messageId' = outbox.ri_resource::jsonb->'id'->>'msgId'
            where outbox.ri_type_id = 'WS_OUTBOX'
              and outbox.ri_resource::jsonb->'route'->>'topicId' = 'group-state.event'
              and (outbox.ri_resource::jsonb->'payload'->>'resource')::jsonb->'event'->>'requestId' = ${requestId}
        `;
        assert.deepEqual(rows.length, 1, 'Exactly one committed delta row and matching sidecar');
        return decodeWsOutboxProvenance(JSON.parse(rows[0]!.proof));
    }
    finally {
        await sql.end();
    }
}

if (import.meta.main) {
    await runGroupDeltaClusterProof();
    console.log('PASS: real group delta produced on A reached its frozen authenticated session only on B.');
}
