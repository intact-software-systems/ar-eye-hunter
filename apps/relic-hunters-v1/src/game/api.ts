import {
    decodeRelicSnapshotPayload,
    type RelicCommand,
    type RelicPublicSnapshot
} from '@relic-hunters/mod.ts';
import { readApiBaseUrl } from '@shared-web/browser/api-client-config.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { newApiRequestHeaders, readApiErrorBody } from '@shared-web/browser/api/send-api-http-request.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { Try } from '@shared/resilience/Either.ts';

/** The server could not read a command of this page: the two are of different versions while a release goes out. */
function toVersionsDifferText(session: AuthSession): string {
    // A reload signs a guest out; the booking link brings the guest back to the seat.
    const next = session.guestRoom ? 'open your booking link again' : 'reload the page';
    return `The game is being updated. Wait a minute, then ${next}.`;
}

export async function fetchRelicSnapshot(
    gameId: string,
    signal?: AbortSignal
): Promise<RelicPublicSnapshot | undefined> {
    const session = rallar.session();
    if (!session) {
        return undefined;
    }

    const path = `/api/relic/games/${encodeURIComponent(gameId)}`;
    const response = await fetch(`${readApiBaseUrl()}${path}`, {
        headers: newApiRequestHeaders({ authSession: session }),
        signal
    });
    if (response.status === 404 || response.status === 204) {
        return undefined;
    }
    if (!response.ok) {
        throw new Error(`Failed to load expedition: ${response.status}`, {
            cause: new ApiHttpError('GET', path, response.status, '', response.headers)
        });
    }

    return await decodeRelicResponse(response, 'Failed to load expedition');
}

export async function initializeRelicGame(gameId: string): Promise<RelicPublicSnapshot | undefined> {
    const session = rallar.session();
    if (!session) {
        return undefined;
    }
    const response = await fetch(
        `${readApiBaseUrl()}/api/relic/games/${encodeURIComponent(gameId)}/initialize/requests/${crypto.randomUUID()}`,
        { method: 'POST', headers: newApiRequestHeaders({ authSession: session }) }
    );
    if (!response.ok) {
        throw new Error(`Failed to initialize expedition: ${response.status}`);
    }
    return await decodeRelicResponse(response, 'Failed to initialize expedition');
}

export async function resetRelicGame(gameId: string): Promise<RelicPublicSnapshot | undefined> {
    const session = rallar.session();
    if (!session) {
        return undefined;
    }

    const response = await fetch(
        `${readApiBaseUrl()}/api/relic/games/${encodeURIComponent(gameId)}/reset/requests/${crypto.randomUUID()}`,
        { method: 'POST', headers: newApiRequestHeaders({ authSession: session }) }
    );
    if (!response.ok) {
        throw new Error(`Failed to reset expedition: ${response.status}`);
    }

    return await decodeRelicResponse(response, 'Failed to reset expedition');
}

export interface RelicCommandRequest {
    readonly gameId: string;
    readonly command: RelicCommand;
    readonly requestId: string;
    readonly sessionId: string;
}

export async function sendRelicCommand(
    { gameId, command, requestId, sessionId }: RelicCommandRequest
): Promise<RelicPublicSnapshot | undefined> {
    const session = rallar.session();
    if (!session || session.sessionId !== sessionId) {
        return undefined;
    }

    const path = `/api/relic/games/${encodeURIComponent(gameId)}/commands/requests/${encodeURIComponent(requestId)}`;
    const response = await fetch(`${readApiBaseUrl()}${path}`, {
        method: 'POST',
        headers: newApiRequestHeaders({ authSession: session }),
        body: JSON.stringify(command)
    });
    if (!response.ok) {
        const body = await readApiErrorBody(response);
        throw toRelicCommandError(session, new ApiHttpError('POST', path, response.status, body, response.headers));
    }

    return await decodeRelicResponse(response, 'Failed to send expedition command');
}

/** A durable AppInbox refusal; transport/auth failures do not establish a command outcome. */
export class RelicCommandRefusedError extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.name = 'RelicCommandRefusedError';
        this.code = code;
    }
}

async function decodeRelicResponse(response: Response, failure: string): Promise<RelicPublicSnapshot> {
    const decoded = decodeRelicSnapshotPayload(await response.json());
    if (decoded.right === undefined) {
        throw new Error(`${failure}: ${decoded.left?.message ?? 'Invalid expedition snapshot'}`);
    }
    return decoded.right;
}

function toRelicCommandError(session: AuthSession, answer: ApiHttpError): Error {
    const { status, bodyText: body } = answer;
    // An unreadable error body cannot establish a durable result.
    const value = Try.compute<ApiJsonValue>(() => JSON.parse(body)).fold(() => null, (parsed) => parsed);
    const error = isApiJsonObject(value) && typeof value.error === 'string' ? value.error : undefined;
    if (isApiJsonObject(value) && value.status === 'refused' && typeof value.code === 'string' && error !== undefined) {
        return new RelicCommandRefusedError(value.code, error);
    }
    return new Error(
        status === 400 && error === 'Invalid relic command'
            ? toVersionsDifferText(session)
            : `Failed to send expedition command: ${status} ${body}`,
        { cause: answer }
    );
}
