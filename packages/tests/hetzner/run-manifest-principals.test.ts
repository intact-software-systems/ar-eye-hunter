import { load } from 'js-yaml';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess } from './owned-test-process.ts';

interface WorkflowStep {
    readonly name?: string;
    readonly run?: string;
    readonly env?: Readonly<Record<string, string>>;
}

interface AuthRequest {
    readonly operation: 'register' | 'login';
    readonly username: string;
    readonly password: string;
    readonly invitationCode?: string;
}

/** A stand-in for the API's two auth routes, which keeps the users it registers. */
interface AuthApi {
    readonly baseUrl: string;
    readonly requests: AuthRequest[];
    readonly passwordByUsername: Map<string, string>;
}

interface RegistrationAnswer {
    readonly status: number;
    readonly headers: Readonly<Record<string, string>>;
}

interface AuthApiState extends Pick<AuthApi, 'requests' | 'passwordByUsername'> {
    readonly registrationAnswer: RegistrationAnswer | undefined;
}

interface RunnerStepsInput {
    readonly directory: string;
    readonly apiBaseUrl: string;
    /** The checked-out revision's tree; this repository when absent. */
    readonly checkout?: string;
    readonly manifestPath?: string;
    readonly agentSource?: string;
    readonly operatorPhase?: string;
    readonly roomId?: string;
    readonly password?: string;
}

interface RunnerStepsOutcome {
    readonly manifestText: string;
    readonly log: string;
    readonly output: string;
}

const repoRoot = path.resolve(__dirname, '../../..');
const MANIFESTS = path.join(repoRoot, 'apps/rallar-black-box/manifests/hetzner');
const GRANTED_MANIFEST_PATH = path.join(MANIFESTS, '25-publication-workload-granted-5-agent-30s.json');
const SMOKE_MANIFEST_PATH = path.join(MANIFESTS, '03-rtc-smoke-2-agent.json');
const ROOM_ID = 'hetzner-headless-room';
const PASSWORD = 'never-shown-password';
const INVITATION_CODE = 'never-shown-code';
const PRINCIPAL_STEP = 'Read agent principals';
const MATERIALIZE_STEP = 'Materialize run manifest';

async function createDirectory(context: TestContext): Promise<string> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-run-principals-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    return directory;
}

/** The username the hosted agents sign in with, from the function they take it from. */
function readWorkerUsername(agentId: string): string {
    const source = 'source scripts/hosted-rallar/controller/rallar-headless-worker-env.sh; to_rallar_headless_worker_agent_username "$1" "$2"';
    return execFileSync('bash', ['-c', source, 'bash', agentId, ROOM_ID], { cwd: repoRoot, encoding: 'utf8' });
}

/** A given registration answer replaces the API's own, whoever registers. */
async function startAuthApi(context: TestContext, registrationAnswer?: RegistrationAnswer): Promise<AuthApi> {
    const requests: AuthRequest[] = [];
    const passwordByUsername = new Map<string, string>();
    const server = createServer((request, response) => {
        void answerAuthRequest(request, response, { requests, passwordByUsername, registrationAnswer });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    context.onTestFinished(async () => {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    });
    return { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, passwordByUsername };
}

async function answerAuthRequest(
    request: IncomingMessage,
    response: ServerResponse,
    api: AuthApiState
): Promise<void> {
    const route = /^\/api\/auth\/(register|login)\/requests\/[A-Za-z0-9_-]{20,128}$/.exec(request.url ?? '');
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
        chunks.push(chunk);
    }
    const { username, password, invitationCode } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const operation = route?.[1] as AuthRequest['operation'];
    api.requests.push({ operation, username, password, ...(invitationCode === undefined ? {} : { invitationCode }) });
    const known = api.passwordByUsername.get(username);
    const answer = (status: number, body: object) => {
        response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    };
    if (operation === 'register' && api.registrationAnswer !== undefined) {
        response.writeHead(api.registrationAnswer.status, api.registrationAnswer.headers).end('never-shown-body');
        return;
    }
    if (operation === 'register' && known === undefined) {
        api.passwordByUsername.set(username, password);
        answer(201, { clientId: `client-of-${username}`, username });
        return;
    }
    if (operation === 'register') {
        answer(409, { code: 'auth-user-exists' });
        return;
    }
    if (known === password) {
        answer(200, { clientId: `client-of-${username}`, username, accessToken: 'never-shown-token' });
        return;
    }
    answer(401, { error: 'never-shown-body' });
}

async function readWorkflowJobs(fileName: string): Promise<Readonly<Record<string, { steps?: WorkflowStep[]; with?: Record<string, string>; }>>> {
    const text = await readFile(path.join(repoRoot, '.github/workflows', fileName), 'utf8');
    return (load(text) as { jobs: Record<string, { steps?: WorkflowStep[]; with?: Record<string, string>; }>; }).jobs;
}

/** Runs the bodies of the runner's principal and materialization steps, in the workflow's order. */
async function runRunnerSteps(context: TestContext, input: RunnerStepsInput): Promise<RunnerStepsOutcome> {
    const { steps = [] } = (await readWorkflowJobs('hetzner-distributed-recipe-runner.yml')).run;
    const outputPath = path.join(input.directory, 'outputs.txt');
    const environment = {
        PATH: process.env.PATH,
        TMPDIR: input.directory,
        TSX_DISABLE_CACHE: '1',
        RUNNER_TEMP: input.directory,
        GITHUB_OUTPUT: outputPath,
        SOURCE_MANIFEST_PATH: input.manifestPath ?? GRANTED_MANIFEST_PATH,
        INPUT_AGENT_SOURCE: input.agentSource ?? 'external',
        INPUT_OPERATOR_PHASE: input.operatorPhase ?? 'run',
        INPUT_ROOM_ID: input.roomId ?? ROOM_ID,
        RALLAR_API_BASE_URL: input.apiBaseUrl,
        EFFECTIVE_APPLICATION_ID: 'rallar-server',
        EFFECTIVE_WORKSPACE_ID: 'default',
        CONTROL_RUN_ID: 'owned-control',
        DISTRIBUTED_RUN_ID: 'owned-distributed',
        GITHUB_REPOSITORY: 'literal/owned',
        GITHUB_RUN_ID: 'owned-run',
        GITHUB_RUN_ATTEMPT: '1'
    };
    let output = '';
    for (const step of steps.filter(({ name }) => name === PRINCIPAL_STEP || name === MATERIALIZE_STEP)) {
        const outputs = await readFile(outputPath, 'utf8').catch(() => '');
        const outcome = await runOwnedTestProcess(context, {
            executable: 'bash',
            args: ['-c', step.run ?? 'exit 1'],
            options: {
                cwd: input.checkout ?? repoRoot,
                env: {
                    ...environment,
                    ...(step.name === PRINCIPAL_STEP
                        ? { RALLAR_BLACK_BOX_PASSWORD: input.password ?? PASSWORD, RALLAR_BLACK_BOX_INVITATION_CODE: INVITATION_CODE }
                        : { PRINCIPALS_PATH: /^principals_path=(.*)$/m.exec(outputs)?.[1] ?? '' })
                }
            }
        });
        output += outcome.stdout + outcome.stderr;
    }
    return {
        manifestText: await readFile(path.join(input.directory, 'rallar-distributed-manifest.json'), 'utf8'),
        log: await readFile(path.join(input.directory, 'hetzner-operation.log'), 'utf8'),
        output
    };
}

/** A checkout from before the principals: no script that reads them, and a materializer without the option. */
async function createOlderCheckout(context: TestContext): Promise<string> {
    const checkout = await createDirectory(context);
    const actions = path.join(checkout, 'scripts/hosted-rallar/actions');
    await mkdir(actions, { recursive: true });
    await symlink(path.join(repoRoot, 'node_modules'), path.join(checkout, 'node_modules'));
    await writeFile(
        path.join(actions, 'materialize-hetzner-run-manifest.mjs'),
        `import { writeFileSync } from 'node:fs';
        const valueOf = (name) => process.argv[process.argv.indexOf(name) + 1];
        if (process.argv.includes('--principals')) throw new Error('Unknown option: --principals');
        writeFileSync(valueOf('--output'), JSON.stringify({ source: valueOf('--source') }));
        writeFileSync(valueOf('--record-output'), '{}');`
    );
    return checkout;
}

/** The step refuses, writes no manifest, and leaves its reason in the operation log the diagnostics read. */
async function expectRefused(context: TestContext, input: Omit<RunnerStepsInput, 'directory'>, message: string): Promise<void> {
    const directory = await createDirectory(context);
    await expect(runRunnerSteps(context, { ...input, directory })).rejects.toBeInstanceOf(Error);
    const log = await readFile(path.join(directory, 'hetzner-operation.log'), 'utf8');
    expect(log).toContain('RALLAR_OPERATION_STAGE=manifest-materialization');
    expect(log).toContain(message);
    expect(log).not.toContain('never-shown');
    expect(await readdir(directory)).not.toContain('rallar-distributed-manifest.json');
}

describe('a hosted run whose manifest names its agents\' principals', () => {
    it.for(['prepare', 'run'])('grants the principals of the users the agents sign in as in the %s phase', async (operatorPhase, context) => {
        const api = await startAuthApi(context);
        const directory = await createDirectory(context);
        const outcome = await runRunnerSteps(context, { directory, apiBaseUrl: `${api.baseUrl}/`, operatorPhase });
        const usernames = ['controller-02', 'controller-03', 'controller-04'].map(readWorkerUsername);

        expect(api.requests).toEqual(usernames.map((username) => ({
            operation: 'register',
            username,
            password: PASSWORD,
            invitationCode: INVITATION_CODE
        })));
        for (const username of usernames) {
            expect(outcome.manifestText).toContain(`/groups/${ROOM_ID}/publication-grants/client-of-${username}/grant/`);
        }
        expect(outcome.manifestText).not.toContain('{principal:');
    });

    it('reads the same principals again from users that exist, and leaves no secret in any file or output', async (context) => {
        const api = await startAuthApi(context);
        const first = await runRunnerSteps(context, { directory: await createDirectory(context), apiBaseUrl: api.baseUrl });
        const directory = await createDirectory(context);
        const second = await runRunnerSteps(context, { directory, apiBaseUrl: api.baseUrl });

        expect(second.manifestText).toBe(first.manifestText);
        expect(api.requests.slice(3).map(({ operation }) => operation)).toEqual(
            ['register', 'login', 'register', 'login', 'register', 'login']
        );
        expect(second.output).not.toContain('never-shown');
        for (const entry of await readdir(directory, { withFileTypes: true })) {
            if (entry.isFile()) {
                expect(await readFile(path.join(directory, entry.name), 'utf8'), entry.name).not.toContain('never-shown');
            }
        }
    });

    it.for([401, 403])('reads the principals of users that exist from an API that answers a registration with HTTP %i', async (status, context) => {
        const api = await startAuthApi(context, { status, headers: {} });
        for (const agentId of ['controller-02', 'controller-03', 'controller-04']) {
            api.passwordByUsername.set(readWorkerUsername(agentId), PASSWORD);
        }

        const outcome = await runRunnerSteps(context, { directory: await createDirectory(context), apiBaseUrl: api.baseUrl });

        expect(outcome.manifestText).toContain(`/publication-grants/client-of-${readWorkerUsername('controller-04')}/grant/`);
    });

    it('names the agent whose user the API neither registers nor signs in', async (context) => {
        const api = await startAuthApi(context, { status: 403, headers: {} });
        await expectRefused(
            context,
            { apiBaseUrl: api.baseUrl },
            'Agent controller-02: RALLAR_BLACK_BOX_INVITATION_CODE must hold the current invitation code: the API refused its ' +
                'registration with HTTP 403 and answered its login with HTTP 401.'
        );
    });

    it('asks nothing for a manifest that names no principal, whatever the run lacks', async (context) => {
        const directory = await createDirectory(context);
        await writeFile(path.join(directory, 'outputs.txt'), '');
        const outcome = await runRunnerSteps(context, {
            directory,
            apiBaseUrl: '',
            manifestPath: SMOKE_MANIFEST_PATH,
            agentSource: 'hetzner',
            roomId: '',
            password: ''
        });

        expect(outcome.log).not.toMatch(/principal/i);
        expect(await readFile(path.join(directory, 'outputs.txt'), 'utf8')).not.toContain('principals_path');
        expect(await readdir(directory)).not.toContain('rallar-run-principals.json');
    });

    it('leaves a run of an older revision, which knows no principals, as it was', async (context) => {
        const directory = await createDirectory(context);
        const checkout = await createOlderCheckout(context);
        const outcome = await runRunnerSteps(context, {
            directory,
            checkout,
            apiBaseUrl: '',
            manifestPath: SMOKE_MANIFEST_PATH
        });

        expect(JSON.parse(outcome.manifestText)).toEqual({ source: SMOKE_MANIFEST_PATH });
    });

    it('names the agent whose existing user has another password', async (context) => {
        const api = await startAuthApi(context);
        api.passwordByUsername.set(readWorkerUsername('controller-03'), 'another');
        await expectRefused(
            context,
            { apiBaseUrl: api.baseUrl },
            'Agent controller-03: its user exists, but the API answered its login with HTTP 401.'
        );
    });

    it.for([400, 429, 503])('asks for no login after a registration answered with HTTP %i', async (status, context) => {
        const api = await startAuthApi(context, { status, headers: {} });
        await expectRefused(
            context,
            { apiBaseUrl: api.baseUrl },
            `Agent controller-02: the API answered its registration with HTTP ${status}.`
        );
        expect(api.requests.map(({ operation }) => operation)).toEqual(['register']);
    });

    it('sends the password to no address the API redirects to', async (context) => {
        const elsewhere = await startAuthApi(context);
        // 307 keeps the method and the body; the path is one the other address answers.
        const location = `${elsewhere.baseUrl}/api/auth/register/requests/redirected-principal-request`;
        const api = await startAuthApi(context, { status: 307, headers: { location } });
        await expectRefused(context, { apiBaseUrl: api.baseUrl }, 'Agent controller-02: the API gave no answer (unexpected redirect).');
        expect(elsewhere.requests).toEqual([]);
    });

    it('names the agent the API does not answer', async (context) => {
        await expectRefused(context, { apiBaseUrl: 'http://127.0.0.1:1' }, 'Agent controller-02: the API gave no answer (bad port).');
    });

    it.for([
        {
            label: 'agents whose users are not known before the run',
            input: { agentSource: 'hetzner' },
            message:
                'names the principals of agents controller-02, controller-03, controller-04, which are read only for agent_source=external; this run has agent_source=hetzner'
        },
        { label: 'a run without the API base URL', input: { apiBaseUrl: '' }, message: 'api_base_url' },
        { label: 'a run without the password', input: { password: '' }, message: 'RALLAR_BLACK_BOX_PASSWORD' },
        { label: 'a run without a room', input: { roomId: '' }, message: 'Agent controller-02: Per-agent users need' }
    ])('refuses $label before it asks the API', async ({ input, message }, context) => {
        const api = await startAuthApi(context);
        await expectRefused(context, { apiBaseUrl: api.baseUrl, ...input }, message);
        expect(api.requests).toEqual([]);
    });

    it('gives the password to the principal step and not to the materializer, and the API to both GitHub Free runner calls', async () => {
        const { steps = [] } = (await readWorkflowJobs('hetzner-distributed-recipe-runner.yml')).run;
        const principalStep = steps.find(({ name }) => name === PRINCIPAL_STEP);
        expect(principalStep?.env).toMatchObject({
            RALLAR_API_BASE_URL: '${{ inputs.api_base_url }}',
            RALLAR_BLACK_BOX_PASSWORD: '${{ secrets.RALLAR_BLACK_BOX_PASSWORD }}',
            RALLAR_BLACK_BOX_INVITATION_CODE: '${{ secrets.RALLAR_BLACK_BOX_INVITATION_CODE }}'
        });
        const materializeStep = steps.find(({ name }) => name === MATERIALIZE_STEP);
        expect(materializeStep?.env).toMatchObject({ PRINCIPALS_PATH: '${{ steps.agent_principals.outputs.principals_path }}' });
        expect(JSON.stringify(materializeStep?.env)).not.toContain('secrets.');

        const jobs = await readWorkflowJobs('github-free-distributed-recipe.yml');
        for (const name of ['prepare-hetzner', 'operator']) {
            expect(jobs[name].with, name).toMatchObject({ api_base_url: '${{ inputs.api_base_url }}' });
        }
    });
});
