import { toAgentReloadResult } from '@shared-test/rallar-bb-test/alm/browser-control-agent-resume.ts';
import type { ControlCommandEnvelope, ControlResultEnvelope } from '@shared-test/rallar-bb-test/control-protocol.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';

import { runControlRuntimeCommand } from './run-control-runtime-command.ts';

/** The result envelope a socket agent answers with: a written reload, or the command run on a fresh runtime. */
export async function runSocketCommand(command: ControlCommandEnvelope): Promise<ControlResultEnvelope> {
    const result = command.command.kind === 'agent.reload'
        ? toAgentReloadResult({
            commandId: command.commandId,
            readyTimeoutMs: command.command.readyTimeoutMs,
            written: 'written',
            atEpochMs: Date.now()
        })
        : await runControlRuntimeCommand(createDefaultRallarBlackBoxTestRuntime(), command);
    return {
        kind: 'result',
        protocolVersion: 1,
        runId: command.runId,
        agentId: command.agentId!,
        commandId: command.commandId,
        ok: result.ok,
        result
    };
}
