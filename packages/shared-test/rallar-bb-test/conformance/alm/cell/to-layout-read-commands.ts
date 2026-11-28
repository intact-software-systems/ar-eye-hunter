import type { RallarBlackBoxTestCommand } from '../../../rallar-black-box-test-contracts.ts';

import type { AlmConformanceStepInput } from '../alm-conformance-scenario-definition.ts';
import { toCommandId } from '../alm-conformance-step-identities.ts';
import { SUBSCRIPTION_COMMAND_TIMEOUT_MS } from '../granted-topic/subscription-phase-budgets.ts';

/** A page's two reads of the layout it accepted around one hold, each placed where the hold's owner puts it. */
export interface AlmLayoutReadCommands {
    /** Right before the hold. */
    readonly beforeHold: RallarBlackBoxTestCommand;
    /** Right after the hold's release. */
    readonly afterRelease: RallarBlackBoxTestCommand;
}

/** The names the two reads carry after the cell's prefix and the role, which `assessAlmLayoutHeld` finds them by. */
export const ALM_LAYOUT_READ_NAMES = { beforeHold: 'path-before-hold', afterRelease: 'path-after-release' } as const;

/**
 * The page's health, which names the layout it accepted, read before a hold and after its release. Each read passes
 * whatever it reads: `assessAlmLayoutHeld` compares them once every role's recipe ended, so a layout that changed under
 * the hold fails the cell by name without ending this page's recipe, which would cancel the other pages before a send
 * they dropped could show.
 */
export function toLayoutReadCommands(step: AlmConformanceStepInput): AlmLayoutReadCommands {
    return {
        beforeHold: toLayoutRead(step, ALM_LAYOUT_READ_NAMES.beforeHold),
        afterRelease: toLayoutRead(step, ALM_LAYOUT_READ_NAMES.afterRelease)
    };
}

function toLayoutRead(step: AlmConformanceStepInput, name: string): RallarBlackBoxTestCommand {
    return { kind: 'health', commandId: toCommandId(step, name), timeoutMs: SUBSCRIPTION_COMMAND_TIMEOUT_MS };
}
