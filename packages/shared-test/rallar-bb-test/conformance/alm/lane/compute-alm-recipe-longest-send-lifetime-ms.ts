import { AL_CHANNEL_SEND_DEFAULTS } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';

import { isRallarBlackBoxTestMessagesSendCommand } from '../../../alm/is-rallar-black-box-test-messages-send-command.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestMessagesSendCommand
} from '../../../rallar-black-box-test-contracts.ts';
import { toNestedRecipeCommands } from '../../../recipe/to-nested-recipe-commands.ts';
import { isJsonRecordValue } from '../../../schema/json-schema-validation.ts';

/**
 * The longest lifetime of an ALM message the commands create, themselves or nested; 0 when they create none. A
 * `messages.send` lives its stated `ttlMs`, or its channel purpose's (absent, a send to a peer is a `command`, any other
 * a `notification`); a `messages.reply` its `command` purpose's, which the page's reply takes; an `rtc.send` through
 * the RTC lane entry (`transport: 'messages.rtc'`) its stated `ttlMs`, or the `command` purpose's, which equals the
 * entry's own default. A replay re-admits an earlier send's envelope and a raw `rtc.send` creates no ALM message, so
 * neither adds a lifetime.
 */
export function computeAlmRecipeLongestSendLifetimeMs(commands: readonly RallarBlackBoxTestCommand[]): number {
    return Math.max(0, ...commands.map(computeCommandLifetimeMs));
}

function computeCommandLifetimeMs(command: RallarBlackBoxTestCommand): number {
    if (isRallarBlackBoxTestMessagesSendCommand(command)) {
        return command.ttlMs ?? AL_CHANNEL_SEND_DEFAULTS[toSendPurpose(command)].ttlMs;
    }
    if (command.kind === 'messages.reply') {
        return AL_CHANNEL_SEND_DEFAULTS.command.ttlMs;
    }
    if (command.kind === 'rtc.send' && command.transport === 'messages.rtc') {
        const send = command.send;
        return isJsonRecordValue(send) && typeof send.ttlMs === 'number'
            ? send.ttlMs
            : AL_CHANNEL_SEND_DEFAULTS.command.ttlMs;
    }
    return computeAlmRecipeLongestSendLifetimeMs(toNestedRecipeCommands(command));
}

function toSendPurpose(send: RallarBlackBoxTestMessagesSendCommand): keyof typeof AL_CHANNEL_SEND_DEFAULTS {
    return send.purpose ?? (send.toPeer === undefined ? 'notification' : 'command');
}
