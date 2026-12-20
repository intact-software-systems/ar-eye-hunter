import { isRallarBlackBoxTestMessagesSendCommand } from '@shared-test/rallar-bb-test/alm/is-rallar-black-box-test-messages-send-command.ts';
import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import { toNestedCommands } from './to-nested-commands.ts';

/**
 * The ordering keys of a recipe's ordered room sends, loop templates as written: each opens or extends one room track
 * the sending page holds. A world broadcast and a peer send hold none.
 */
export function toOrderedRoomSendKeys(recipe: RallarBlackBoxTestRecipe): ReadonlySet<string> {
    return new Set(
        toNestedCommands(recipe.commands)
            .filter(isRallarBlackBoxTestMessagesSendCommand)
            .filter((send) => send.scope !== 'world' && send.toPeer === undefined)
            .flatMap((send) => send.orderingKey === undefined ? [] : [send.orderingKey])
    );
}
