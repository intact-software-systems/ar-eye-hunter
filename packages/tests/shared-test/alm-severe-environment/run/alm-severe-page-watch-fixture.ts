import type { AlmSeverePageEvent } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/record/decode-alm-severe-page-events.ts';
import type { RallarBlackBoxTestRecord } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

export const AGENT_IDS = { publisher: 'agent-a', 'joining-publisher': 'agent-b', subscriber: 'agent-c' };

export function toPageEvent(
    agentId: string,
    topic: string,
    { atEpochMs, payload = {} }: Readonly<{ atEpochMs: number; payload?: RallarBlackBoxTestRecord; }>
): AlmSeverePageEvent {
    return { agentId, atEpochMs, topic, commandId: undefined, payload, data: {} };
}

/** The end of the page's recipe: ok, or with its own error. */
export function toRecipeEndEvent(agentId: string, error?: string): AlmSeverePageEvent {
    return toPageEvent(agentId, 'rallar.bb.command.result', {
        atEpochMs: 0,
        payload: {
            kind: 'recipe.run',
            ok: error === undefined,
            ...(error === undefined ? {} : { error: { code: 'RALLAR_BLACK_BOX_COMMAND_FAILED', message: error } })
        }
    });
}
