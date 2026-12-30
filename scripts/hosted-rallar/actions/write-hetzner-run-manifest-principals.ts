#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
    decodeNonBlankText,
    decodeRecord
} from '../../../packages/shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import type { RegisterRequest } from '../../../packages/shared/api/api-config.ts';
import { toApiMutationRequestPath } from '../../../packages/shared/api/mutation/api-mutation-request.ts';
import { Either } from '../../../packages/shared/resilience/Either.ts';
import { toError } from '../../../packages/shared/resilience/to-error.ts';

import { toHetznerRunManifestPrincipalAgentIds } from './resolve-hetzner-run-manifest-principals.mjs';

/** One hosted run's question: which principals does its manifest name, and as which users do those agents sign in. */
export interface HetznerRunManifestPrincipalsInput {
    readonly sourcePath: string;
    /** Written only for a manifest that names principals: `{ "<agentId>": "<principalId>" }`, as `--principals` reads it. */
    readonly outputPath: string;
    readonly agentSource: string;
    readonly apiBaseUrl: string;
    readonly roomId: string;
    readonly password: string;
    /** Empty for a server whose registration is open. */
    readonly invitationCode: string;
}

interface AuthAnswer {
    readonly status: number;
    /** Read only from an answer that carries a session or a user, never logged. */
    readonly clientId: string | undefined;
}

const WORKER_ENVIRONMENT_SCRIPT = fileURLToPath(
    new URL('../controller/rallar-headless-worker-env.sh', import.meta.url)
);
const AUTH_REQUEST_TIMEOUT_MS = 60_000;

/** Writes the principals the manifest names and gives their agent ids: none, and no request, for a manifest that names none. */
export async function writeHetznerRunManifestPrincipals(
    input: HetznerRunManifestPrincipalsInput
): Promise<Either<string, readonly string[]>> {
    const agentIds = toHetznerRunManifestPrincipalAgentIds(JSON.parse(await readFile(input.sourcePath, 'utf8')));
    if (agentIds.length === 0) {
        return Either.ofRight([]);
    }
    const refusal = validatePrincipalsInput(input, agentIds);
    if (refusal !== undefined) {
        return Either.ofLeft(refusal);
    }
    const principalIdsByAgentId: Record<string, string> = {};
    for (const agentId of agentIds) {
        const username = readWorkerUsername(agentId, input.roomId);
        const principal = username.right === undefined
            ? username
            : await readAgentPrincipal(input.apiBaseUrl, {
                username: username.right,
                password: input.password,
                invitationCode: input.invitationCode
            });
        if (principal.right === undefined) {
            return Either.ofLeft(`Agent ${agentId}: ${principal.left}`);
        }
        principalIdsByAgentId[agentId] = principal.right;
    }
    await writeFile(input.outputPath, `${JSON.stringify(principalIdsByAgentId, null, 2)}\n`);
    return Either.ofRight(agentIds);
}

/** The principal of the credential's user: the API signs in a user that it does not register. */
export async function readAgentPrincipal(
    apiBaseUrl: string,
    account: RegisterRequest
): Promise<Either<string, string>> {
    try {
        const registered = await writeAuthRequest(apiBaseUrl, '/api/auth/register', account);
        if (![401, 403, 409].includes(registered.status)) {
            return toPrincipal(registered, 201, 'the API answered its registration');
        }
        const { username, password } = account;
        const signedIn = await writeAuthRequest(apiBaseUrl, '/api/auth/login', { username, password });
        return toPrincipal(
            signedIn,
            200,
            registered.status === 409
                ? 'its user exists, but the API answered its login'
                : 'RALLAR_BLACK_BOX_INVITATION_CODE must hold the current invitation code: the API refused its ' +
                    `registration with HTTP ${registered.status} and answered its login`
        );
    }
    catch (error) {
        // `fetch` says only "fetch failed"; its cause names the refused connection or redirect.
        const failure = toError(error);
        const reason = failure.cause instanceof Error ? failure.cause.message : failure.message;
        return Either.ofLeft(`the API gave no answer (${reason}).`);
    }
}

function validatePrincipalsInput(
    input: HetznerRunManifestPrincipalsInput,
    agentIds: readonly string[]
): string | undefined {
    if (input.agentSource !== 'external') {
        return `The manifest names the principals of agents ${agentIds.join(', ')}, which are read only for ` +
            `agent_source=external; this run has agent_source=${input.agentSource}. Run it through ` +
            'github-free-distributed-recipe.yml in hetzner-control mode.';
    }
    const missing = [
        ...(input.apiBaseUrl.trim() === '' ? ['the api_base_url input'] : []),
        ...(input.password === '' ? ['the RALLAR_BLACK_BOX_PASSWORD secret'] : [])
    ];
    return missing.length === 0
        ? undefined
        : `Reading the principals of agents ${agentIds.join(', ')} needs ${missing.join(' and ')}.`;
}

/** The workers' own naming function gives the name, so the user asked about is the user the agent signs in as. */
function readWorkerUsername(agentId: string, roomId: string): Either<string, string> {
    const outcome = spawnSync(
        'bash',
        [
            '-c',
            'source "$1" && to_rallar_headless_worker_agent_username "$2" "$3"',
            'bash',
            WORKER_ENVIRONMENT_SCRIPT,
            agentId,
            roomId
        ],
        { encoding: 'utf8', env: { PATH: process.env.PATH } }
    );
    return outcome.status === 0
        ? Either.ofRight(outcome.stdout)
        : Either.ofLeft(outcome.stderr?.trim() || 'its username could not be read.');
}

async function writeAuthRequest(
    apiBaseUrl: string,
    mutationPath: string,
    credential: RegisterRequest
): Promise<AuthAnswer> {
    const requestPath = toApiMutationRequestPath(mutationPath, `run-principals-${randomUUID()}`);
    const response = await fetch(`${apiBaseUrl.replace(/\/+$/, '')}${requestPath}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(credential),
        // A followed redirect would hand the password to another address.
        redirect: 'error',
        signal: AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS)
    });
    const body = response.ok ? await response.json() : await response.body?.cancel();
    return { status: response.status, clientId: decodeNonBlankText(decodeRecord(body).clientId) };
}

function toPrincipal(answer: AuthAnswer, expectedStatus: number, failure: string): Either<string, string> {
    if (answer.status !== expectedStatus) {
        return Either.ofLeft(`${failure} with HTTP ${answer.status}.`);
    }
    return answer.clientId === undefined
        ? Either.ofLeft(`${failure} without a clientId.`)
        : Either.ofRight(answer.clientId);
}

async function main(): Promise<void> {
    const { values } = parseArgs({
        options: {
            source: { type: 'string', default: '' },
            output: { type: 'string', default: '' },
            'agent-source': { type: 'string', default: '' },
            'api-base-url': { type: 'string', default: '' },
            'room-id': { type: 'string', default: '' }
        }
    });
    const outcome = await writeHetznerRunManifestPrincipals({
        sourcePath: values.source,
        outputPath: values.output,
        agentSource: values['agent-source'],
        apiBaseUrl: values['api-base-url'],
        roomId: values['room-id'],
        password: process.env.RALLAR_BLACK_BOX_PASSWORD ?? '',
        invitationCode: process.env.RALLAR_BLACK_BOX_INVITATION_CODE ?? ''
    });
    outcome.fold((failure) => {
        throw new Error(failure);
    }, (agentIds) => {
        if (agentIds.length > 0) {
            console.log(`Read the principals of agents ${agentIds.join(', ')}.`);
        }
    });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    main().catch((error) => {
        console.error(toError(error).message);
        process.exitCode = 1;
    });
}
