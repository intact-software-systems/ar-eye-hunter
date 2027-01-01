import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { validateSerializedALMessageSize } from '@shared/al-contracts/al-message-resource-limits.ts';
import { parseALWireText } from '@shared/al-contracts/wire-form/parse-al-wire-text.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { Either, Try } from '@shared/resilience/Either.ts';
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

    /** One close event of the socket, whoever closed it. */
    export interface Close {
        readonly code: number;
        readonly reason: string;
    }
}

/**
 * The runner's one authenticated proof socket: it records every decoded AL frame as it arrives and never reconnects,
 * so a close or a refused frame fails every later wait.
 */
export abstract class ClusterProofSocket {
    protected readonly socket: WebSocket;
    protected readonly policy: ClusterProofSocket.Policy;
    readonly #frames: ALMessage[] = [];
    readonly #closes: ClusterProofSocket.Close[] = [];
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
            this.#closes.push({ code: event.code, reason: event.reason });
            this.#wakeWaiters();
        });
        this.socket.addEventListener('error', () => {
            this.#failure ??= new Error(`Proof socket ${policy.label} failed.`);
            this.#wakeWaiters();
        });
    }

    get frames(): readonly ALMessage[] {
        return this.#frames;
    }

    get closes(): readonly ClusterProofSocket.Close[] {
        return this.#closes;
    }

    get closeCodes(): readonly number[] {
        return this.#closes.map((close) => close.code);
    }

    get readyState(): number {
        return this.socket.readyState;
    }

    /** A socket that does not open within the policy's timeout is closed before the open fails. */
    protected async start(): Promise<this> {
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

    /** Resolves with the socket's first close, the one wait a close answers; a recorded failure or the deadline rejects. */
    async waitForClose(): Promise<ClusterProofSocket.Close> {
        return await this.#waitUntil(() => this.#closes[0], () => this.#assertNotFailed(), 'the socket to close');
    }

    /** Resolves with the first value `read` answers; a recorded failure, a close or the deadline rejects first. */
    protected async waitFor<Value>(read: () => Value | undefined, awaited: string): Promise<Value> {
        return await this.#waitUntil(read, () => this.#assertUsable(), awaited);
    }

    assertOpen(): void {
        this.#assertUsable();
        assert.equal(this.socket.readyState, WebSocket.OPEN, `Proof socket ${this.policy.label} is open`);
    }

    send(frame: ALMessage): void {
        this.socket.send(JSON.stringify(frame));
    }

    close(reason = this.policy.closeReason): void {
        this.socket.close(1000, reason);
    }

    /** Takes one decoded frame into the proof's state; a refused frame fails the socket, and the next wait rethrows it. */
    protected setFrame(_frame: ALMessage): Either<Error, true> {
        return Either.ofRight(true);
    }

    async #waitUntil<Value>(
        read: () => Value | undefined,
        assertWaitable: () => void,
        awaited: string
    ): Promise<Value> {
        const { label, timeoutMs, now } = this.policy;
        const deadline = now() + timeoutMs;
        while (true) {
            const value = read();
            if (value !== undefined) {
                return value;
            }
            assertWaitable();
            const remaining = deadline - now();
            if (remaining <= 0) {
                throw new Error(`Proof socket ${label} timed out after ${timeoutMs}ms waiting for ${awaited}.`);
            }
            await this.#waitForEvent(remaining);
        }
    }

    #assertUsable(): void {
        this.#assertNotFailed();
        const close = this.#closes[0];
        if (close !== undefined) {
            throw new Error(
                `Proof socket ${this.policy.label} closed with code ${close.code}; a proof socket never reconnects.`
            );
        }
    }

    #assertNotFailed(): void {
        if (this.#failure) {
            throw this.#failure;
        }
    }

    #record(event: MessageEvent): void {
        decodeProofFrame(event.data, this.policy.label)
            .flatMap<Error, ALMessage>(Either.ofLeft, (frame) => this.setFrame(frame).mapRight(() => frame))
            .fold(
                (failure) => {
                    this.#failure ??= failure;
                },
                (frame) => {
                    this.#frames.push(frame);
                }
            );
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

/** A text frame within the AL message size limit that decodes as an AL message. */
function decodeProofFrame(data: unknown, label: string): Either<Error, ALMessage> {
    if (typeof data !== 'string') {
        return Either.ofLeft(new TypeError(`Proof socket ${label} received a frame that is not text.`));
    }
    const sizeIssue = validateSerializedALMessageSize(data)[0];
    if (sizeIssue) {
        return Either.ofLeft(new TypeError(sizeIssue.message));
    }
    return Try.compute(() => parseALWireText(data)).flatMap<Error, ALMessage>(
        Either.ofLeft,
        (value) => decodeALMessageValue(value).mapLeft((issue) => new TypeError(issue.message))
    );
}

/** The proof socket for a proof that only reads and sends frames. */
export class PlainClusterProofSocket extends ClusterProofSocket {
    static async open(target: ToApiWsUrlInput, policy: ClusterProofSocket.Policy): Promise<PlainClusterProofSocket> {
        return await new PlainClusterProofSocket(target, policy).start();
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
