import { rememberWsCloseEvent } from './local-websocket-session.ts';
import {
    isRemoteWsInteraction,
    runRemoteWsInteraction
} from './remote-browser-websocket-interaction.ts';
import { runLocalWsInteraction } from './run-local-ws-interaction.ts';

export { rememberWsCloseEvent };

export function runWsInteraction(interaction: any, config: any, context: any): Promise<any> {
    return isRemoteWsInteraction(interaction, context)
        ? runRemoteWsInteraction(interaction, config, context)
        : runLocalWsInteraction(interaction, config, context);
}
