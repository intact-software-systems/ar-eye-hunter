import type { RallarServerWsRouterOptions } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts';

/** The fast delivery of a router that is sent no fast message: a test's, or a workload that sends none. */
export const NO_FAST_MESSAGES: RallarServerWsRouterOptions['fastMessages'] = {
    accept: () => Promise.reject(new Error('This router is sent no fast message.'))
};
