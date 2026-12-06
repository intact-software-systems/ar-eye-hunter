import { expect } from 'bun:test';
import assert from 'node:assert/strict';

import type { ControlCommandEnvelope } from '@shared-test/rallar-bb-test/control-protocol.ts';
import type {
    RallarBlackBoxTestResult,
    RallarBlackBoxTestRuntime
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import type { RallarBlackBoxControlService } from '../../src/control-service.ts';
import { runControlRuntimeCommand } from './run-control-runtime-command.ts';

/** Runs one dispatched segment on the agent runtime and records its successful result with the service. */
export async function runSegment(
    service: RallarBlackBoxControlService,
    runtime: RallarBlackBoxTestRuntime,
    envelope: ControlCommandEnvelope
): Promise<void> {
    assert(envelope);
    const result = await runControlRuntimeCommand(runtime, envelope);
    expect(result.ok).toEqual(true);
    recordResult(service, envelope, result);
}

/** Records an agent result for the dispatched envelope and requires the service to accept it. */
export function recordResult(
    service: RallarBlackBoxControlService,
    envelope: ControlCommandEnvelope,
    result: RallarBlackBoxTestResult
): void {
    expect(
        service.receiveClientEnvelope({
            kind: 'result',
            protocolVersion: 1,
            runId: envelope.runId,
            agentId: envelope.agentId!,
            commandId: envelope.commandId,
            ok: result.ok,
            result
        }).accepted
    ).toEqual(true);
}
