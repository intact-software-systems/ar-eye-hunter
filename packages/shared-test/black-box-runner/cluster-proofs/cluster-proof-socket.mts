import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { validateSerializedALMessageSize } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { API_CREATE_WS_PATH, toApiWsUrl, type ToApiWsUrlInput } from '@shared/websocket/to-api-ws-url.ts';
import assert from 'node:assert/strict';
import type { ApiV1RtcTopologyProofApi, ProofSession } from '../topology-replay/api-v1-rtc-topology-proof-api.mts';

/** How long a cluster proof waits for a socket or a condition before it fails. */
export const CLUSTER_PROOF_TIMEOUT_MS = 15_000;

export namespace ClusterProofSocket {
    /** A session's socket on the default upgrade path, authenticated by a single-use ticket the proof API issues. */
    export interface TicketInput {
        readonly api: Pick<ApiV1RtcTopologyProofApi, 'issueWebSocketTicket'>;
        readonly session: ProofSession;
        readonly scope: StateScope;
    }

    /** How one proof names its socket and bounds every wait on it, by its own clock. */
    export interface Policy {
        readonly label: string;
        readonly closeReason: string;
        readonly timeoutMs: number;
        readonly now: () => number;
    }
}

/**
 * The runner's one authenticated proof socket: it records every decoded AL frame as it arrives and never reconnects,
 * so a close or a refused frame fails every later wait.
 */
export class ClusterProofSocket {
    readonly socket: WebSocket;
    protected readonly policy: ClusterProofSocket.Policy;
    readonly #frames: ALMessage[] = [];
    readonly #closeCodes: number[] = [];
    readonly #waiters = new Set<() => void>();
    #failure: Error | undefined;

    protected constructor(target: ToApiWsUrlInput, policy: ClusterProofSocket.Policy) {
        this.policy = policy;
        this.socket = new WebSocket(toApiWsUrl(target));
        this.socket.addEventListener('open', () => this.#wakeWaiters());
        this.socket.addEventListener('message', (event) => {
            this.#record(event);
            this.#wakeWaiters();
        });
        this.socket.addEventListener('close', (event) => {
            this.#closeCodes.push(event.code);
            this.#wakeWaiters();
        });
        this.socket.addEventListener('error', () => {
            this.#failure ??= new Error(`Proof socket ${policy.label} failed.`);
            this.#wakeWaiters();
        });
    }

    static async connect(target: ToApiWsUrlInput, policy: ClusterProofSocket.Policy): Promise<ClusterProofSocket> {
        return await new ClusterProofSocket(target, policy).opened();
    }

    get frames(): readonly ALMessage[] {
        return this.#frames;
    }

    get closeCodes(): readonly number[] {
        return this.#closeCodes;
    }

    /** A socket that does not open within the policy's timeout is closed before the open fails. */
    protected async opened(): Promise<this> {
        try {
            await this.waitFor(
                () => this.socket.readyState === WebSocket.OPEN ? this.socket : undefined,
                'the socket to open'
            );
            return this;
        }
        catch (error) {
            this.close();
            throw error;
        }
    }

    async waitForFrame(predicate: (frame: ALMessage) => boolean, after = 0): Promise<ALMessage> {
        return await this.waitFor(() => this.#frames.slice(after).find(predicate), 'a matching frame');
    }

    /** Resolves with the first value `read` answers; a recorded failure, a close or the deadline rejects first. */
    protected async waitFor<Value>(read: () => Value | undefined, awaited: string): Promise<Value> {
        const { label, timeoutMs, now } = this.policy;
        const deadline = now() + timeoutMs;
        while (true) {
            const value = read();
            if (value !== undefined) {
                return value;
            }
            this.#assertUsable();
            const remaining = deadline - now();
            if (remaining <= 0) {
                throw new Error(`Proof socket ${label} timed out after ${timeoutMs}ms waiting for ${awaited}.`);
            }
            await this.#waitForEvent(remaining);
        }
    }

    assertOpen(): void {
        this.#assertUsable();
        assert.equal(this.socket.readyState, WebSocket.OPEN, `Proof socket ${this.policy.label} is open`);
    }

    send(frame: ALMessage): void {
        this.socket.send(JSON.stringify(frame));
    }

    close(): void {
        this.socket.close(1000, this.policy.closeReason);
    }

    /** A frame the proof refuses throws, which fails the socket; the next wait rethrows it. */
    protected acceptFrame(_frame: ALMessage): void {}

    #assertUsable(): void {
        if (this.#failure) {
            throw this.#failure;
        }
        const closeCode = this.#closeCodes[0];
        if (closeCode !== undefined) {
            throw new Error(
                `Proof socket ${this.policy.label} closed with code ${closeCode}; a proof socket never reconnects.`
            );
        }
    }

    #record(event: MessageEvent): void {
        try {
            if (typeof event.data !== 'string') {
                throw new TypeError(`Proof socket ${this.policy.label} received a frame that is not text.`);
            }
            const sizeIssue = validateSerializedALMessageSize(event.data)[0];
            if (sizeIssue) {
                throw new TypeError(sizeIssue.message);
            }
            const decoded = decodeALMessageValue(JSON.parse(event.data));
            if (decoded.left) {
                throw new TypeError(decoded.left.message);
            }
            const frame = decoded.right!;
            this.acceptFrame(frame);
            this.#frames.push(frame);
        }
        catch (error) {
            this.#failure ??= toError(error);
        }
    }

    async #waitForEvent(timeoutMs: number): Promise<void> {
        await new Promise<void>((resolve) => {
            const wake = (): void => {
                clearTimeout(timeout);
                this.#waiters.delete(wake);
                resolve();
            };
            const timeout = setTimeout(wake, timeoutMs);
            this.#waiters.add(wake);
        });
    }

    #wakeWaiters(): void {
        for (const wake of [...this.#waiters]) {
            wake();
        }
    }
}

/** Issues the session's single-use ticket and answers where its socket upgrades. */
export async function writeClusterProofSocketTarget(input: ClusterProofSocket.TicketInput): Promise<ToApiWsUrlInput> {
    return {
        wsBaseUrl: input.session.wsBaseUrl,
        createWsPath: API_CREATE_WS_PATH,
        sessionId: input.session.sessionId,
        ticket: await input.api.issueWebSocketTicket(input.session),
        scope: input.scope
    };
}

export async function waitForProofCondition(
    read: () => boolean | Promise<boolean>,
    label: string,
    timeoutMs = CLUSTER_PROOF_TIMEOUT_MS
): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!await read()) {
        assert.ok(Date.now() < deadline, `Timed out waiting for ${label}`);
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
}
