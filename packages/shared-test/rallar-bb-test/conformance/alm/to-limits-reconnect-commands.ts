import type { RallarBlackBoxTestCommand, RallarBlackBoxTestRecord } from '../../rallar-black-box-test-contracts.ts';

import type { AlmConformanceRole } from './alm-conformance-roles.ts';
import type { AlmCellResettle, AlmConformanceStepInput } from './alm-conformance-scenario-definition.ts';
import { toConnectCommand } from './alm-conformance-session-commands.ts';
import { toCommandId } from './alm-conformance-step-identities.ts';

/**
 * A session reads its lane-only limits once, when it initialises, so the page closes first and connects again with
 * `limits`, the connect fields that lower or raise them; an empty record connects as the prologue does.
 */
export function toLimitsReconnectCommands(
    step: AlmConformanceStepInput,
    name: string,
    limits: RallarBlackBoxTestRecord
): readonly RallarBlackBoxTestCommand[] {
    const connect = toConnectCommand(step);
    return [
        { kind: 'close', commandId: toCommandId(step, `close-before-${name}`) },
        { ...connect, commandId: toCommandId(step, `connect-${name}`), rallar: { ...connect.rallar, ...limits } }
    ];
}

/**
 * The re-settle after `role`'s reconnect named `name`: the reconnect re-plans the room, and the reconnected page holds
 * its new session and the room's new layout before any other page, so every page applies the room's head before the
 * next frame one of them must admit.
 */
export function toLimitsReconnectResettle(role: AlmConformanceRole, name: string): AlmCellResettle {
    return { name, change: 'replan', after: { [role]: `connect-${name}` } };
}
