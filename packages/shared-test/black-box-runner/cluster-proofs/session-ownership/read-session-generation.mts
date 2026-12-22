import assert from 'node:assert/strict';
import type { ProofSession } from '../../topology-replay/api-v1-rtc-topology-proof-api.mts';
import type { SessionOwnershipProofSocket } from './session-ownership-proof-socket.mts';
import { SESSION_RETIREMENT_BOUND_MS } from './session-ownership-scenario.mts';
import type { SessionOwnershipTrial } from './session-ownership-trial.mts';
import { pauseFor } from './wait-for-outcome.mts';

export interface ReadSessionGenerationInput {
    readonly trial: SessionOwnershipTrial;
    readonly session: ProofSession;
    /** The process the snapshot is read on. */
    readonly readOn: SessionOwnershipProofSocket.Process;
    /** The generation of the session's earlier socket; `null` when the session has had no socket before. */
    readonly earlierGeneration: string | null;
}

/**
 * The generation the client snapshot names for the session's latest socket: the first reading that names one and
 * differs from the earlier socket's. A snapshot that never does within the bound is a setup failure: what a
 * scenario then compares against a generation would be judged against nothing.
 */
export async function readSessionGeneration(input: ReadSessionGenerationInput): Promise<string> {
    const deadline = Date.now() + SESSION_RETIREMENT_BOUND_MS;
    while (true) {
        const generation = await input.trial.readActiveGeneration(input.session, input.readOn);
        if (generation !== null && generation !== input.earlierGeneration) {
            return generation;
        }
        assert.ok(
            Date.now() < deadline,
            `The client snapshot names the generation of ${input.session.label}'s latest socket`
        );
        await pauseFor(25);
    }
}
