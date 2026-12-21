import { describe, expect, it } from 'vitest';

import {
    activateRallarBlackBoxAgentSession,
    type RallarBlackBoxSessionFacade
} from '../../../apps/rallar-black-box/src/app/activate-rallar-black-box-agent-session.ts';

function session(username = 'alice') {
    return {
        clientId: `${username}-client`,
        accessToken: `${username}-token`,
        username,
        sessionId: `${username}-session`,
        expiresAtEpochMs: Date.now() + 60_000
    };
}

// D1135: the tab takes an agent ticket's session through its facade, which pins it as the tab's own.
describe('rallar-black-box agent ticket session', () => {
    it('ends the tab\'s own session, consumes the ticket, then activates its session in the tab', async () => {
        const calls: string[] = [];
        const agent = session('agent');

        const activated = await activateRallarBlackBoxAgentSession(toSessionFacade(calls), {
            consume: async () => {
                calls.push('consume');
                return agent;
            },
            isCancelled: () => false
        });

        expect({ activated, calls }).toEqual({ activated: agent, calls: ['end local', 'consume', 'activate:agent-session'] });
    });

    it('activates nothing when the ticket is consumed after the screen gave it up', async () => {
        const calls: string[] = [];

        const activated = await activateRallarBlackBoxAgentSession(toSessionFacade(calls), {
            consume: async () => session('agent'),
            isCancelled: () => true
        });

        expect({ activated, calls }).toEqual({ activated: undefined, calls: ['end local'] });
    });
});

function toSessionFacade(calls: string[]): RallarBlackBoxSessionFacade {
    return {
        auth: {
            endLocalSession: async () => {
                calls.push('end local');
            },
            activateSession: async (activated) => {
                calls.push(`activate:${activated.sessionId}`);
            }
        }
    };
}
