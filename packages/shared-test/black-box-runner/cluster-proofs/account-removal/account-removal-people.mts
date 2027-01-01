import assert from 'node:assert/strict';

import type { JsonWireObject } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    RALLAR_CRDT_APP_TOPIC_ID,
    RALLAR_CRDT_ROOM_TOPIC_ID,
    RALLAR_CRDT_UPDATE_TYPE_ID,
    type RallarCrdtDocumentRef
} from '@shared/crdt/crdt-types.ts';

export const PROOF_SCOPE = { applicationId: 'account-removal', workspaceId: 'main' };
export const PROOF_DOCUMENT_TYPE = 'black-box-map';
const PASSWORD = 'account-removal-password';

export interface ProofPerson {
    readonly username: string;
    readonly clientId: string;
    readonly sessionId: string;
    readonly accessToken: string;
}

export interface ConnectedPerson extends ProofPerson {
    readonly socket: WebSocket;
    readonly closed: Promise<string>;
}

export interface ProofAnswer {
    readonly status: number;
    readonly body: JsonWireObject;
}

/** Sends the requests of a few people to one API process, each under a request id of its own. */
export class AccountRemovalPeople {
    private readonly baseUrl: string;
    private requestCount = 0;

    private readonly label: string;

    /** Two instances for the same people need two labels, so no request of one repeats a request of the other. */
    constructor(baseUrl: string, label: string) {
        this.baseUrl = baseUrl;
        this.label = label;
    }

    nextRequestId(): string {
        this.requestCount += 1;
        return `account-removal-proof-${this.label}-${this.requestCount}`;
    }

    async post(person: ProofPerson | null, path: string, body: JsonWireObject): Promise<ProofAnswer> {
        const response = await fetch(`${this.baseUrl}${path}/requests/${this.nextRequestId()}`, {
            method: 'POST',
            headers: toHeaders(person),
            body: JSON.stringify(body)
        });
        return { status: response.status, body: await response.json() };
    }

    async change(person: ProofPerson | null, path: string, body: JsonWireObject): Promise<ProofAnswer['body']> {
        const answer = await this.post(person, path, body);
        assert.ok(answer.status < 300, `${path} answered ${answer.status}: ${JSON.stringify(answer.body)}`);
        return answer.body;
    }

    /** A document question, which changes nothing and so carries no request id. */
    async read(person: ProofPerson, path: string, body: object) {
        const response = await fetch(`${this.baseUrl}${path}`, {
            method: 'POST',
            headers: toHeaders(person),
            body: JSON.stringify(body)
        });
        const answer = await response.json();
        assert.equal(response.status, 200, `${path} answered ${response.status}: ${JSON.stringify(answer)}`);
        return answer.result;
    }

    async register(username: string): Promise<ProofPerson> {
        await this.change(null, '/api/auth/register', { username, password: PASSWORD, displayName: username });
        return await this.signIn(username, PASSWORD);
    }

    async signIn(username: string, password: string): Promise<ProofPerson> {
        const { clientId, sessionId, accessToken } = await this.change(null, '/api/auth/login', { username, password });
        return {
            username,
            clientId: String(clientId),
            sessionId: String(sessionId),
            accessToken: String(accessToken)
        };
    }

    async readSignInStatus(username: string): Promise<number> {
        return (await this.post(null, '/api/auth/login', { username, password: PASSWORD })).status;
    }

    async connect(person: ProofPerson): Promise<ConnectedPerson> {
        const { ticket } = await this.change(person, '/api/auth/ws-ticket', {});
        const query = new URLSearchParams({ ...PROOF_SCOPE, ticket: String(ticket) });
        const socket = new WebSocket(`${this.baseUrl.replace(/^http/u, 'ws')}/api/ws/${person.sessionId}?${query}`);
        const closed = new Promise<string>((resolve) => {
            socket.addEventListener('close', ({ code, reason }) => resolve(`${code} ${reason}`));
        });
        await new Promise((resolve, reject) => {
            socket.addEventListener('open', resolve);
            socket.addEventListener('error', reject);
        });
        return { ...person, socket, closed };
    }

    async enterRoom(person: ProofPerson, groupId: string, connectionGenerationId: string): Promise<void> {
        const { applicationId, workspaceId } = PROOF_SCOPE;
        const path = `/api/state/apps/${applicationId}/workspaces/${workspaceId}/groups/${groupId}/sessions/` +
            `${person.sessionId}/requests/${this.nextRequestId()}`;
        const response = await fetch(`${this.baseUrl}${path}`, {
            method: 'PUT',
            headers: toHeaders(person),
            body: JSON.stringify({
                principalId: person.clientId,
                generationId: `presence-${groupId}-${crypto.randomUUID()}`,
                publicationKey: null,
                connectionGenerationId
            })
        });
        assert.ok(response.ok, `Presence in ${groupId} answered ${response.status}: ${await response.text()}`);
    }

    async readConnectionGeneration(person: ProofPerson): Promise<string> {
        const { applicationId, workspaceId } = PROOF_SCOPE;
        const path = `/api/state/apps/${applicationId}/workspaces/${workspaceId}/clients/${person.clientId}`;
        const response = await fetch(`${this.baseUrl}${path}`, { headers: toHeaders(person) });
        assert.equal(response.status, 200);
        const { activeSessions } = await response.json();
        return String(activeSessions[0].generationId);
    }
}

/** One edit of a shared or a personal document, sent as the browser sends it: its replica has a random id. */
export function sendDocumentEdit(person: ConnectedPerson, document: RallarCrdtDocumentRef, text: string): void {
    const updateId = `edit-${crypto.randomUUID()}`;
    const resource = JSON.stringify({
        protocolVersion: 1,
        document,
        updateId,
        replicaId: `replica-${crypto.randomUUID()}`,
        actorId: person.clientId,
        sessionId: person.sessionId,
        lamport: 1,
        parents: [],
        schemaVersion: 1,
        operationVersion: 1,
        createdAtEpochMs: Date.now(),
        payload: { kind: 'batch', operations: [{ kind: 'register.set', path: ['title'], policy: 'lww', value: text }] }
    });
    person.socket.send(JSON.stringify({
        id: {
            v: 4,
            msgId: updateId,
            ts: 0,
            senderId: person.sessionId,
            sessionId: person.sessionId,
            traceId: updateId
        },
        route: {
            topicId: document.roomRef === undefined ? RALLAR_CRDT_APP_TOPIC_ID : RALLAR_CRDT_ROOM_TOPIC_ID,
            resourceId: updateId,
            contextId: document.roomRef?.groupId ?? person.clientId
        },
        targets: toEditTargets(document.roomRef),
        delivery: { reliability: 'best-effort', ack: 'none' },
        payload: { typeId: RALLAR_CRDT_UPDATE_TYPE_ID, contentType: 'application/json', resource }
    }));
}

function toEditTargets(groupRef: GroupRef | undefined) {
    return groupRef === undefined
        ? { mode: 'broadcast', scope: 'world' }
        : { mode: 'broadcast', scope: 'room', groupRef };
}

function toHeaders(person: ProofPerson | null): Record<string, string> {
    return {
        'content-type': 'application/json',
        ...(person !== null && { authorization: `Bearer ${person.accessToken}`, 'x-client-id': person.clientId })
    };
}
