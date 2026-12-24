import type { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

/**
 * What a process does with a live unicast for a session (D1254). `write`: its socket here is the newest connection
 * this process holds for the session. `refuse`: it is, but this process's own lease is not valid, so the message is
 * not written here, and the process that was to publish it publishes none. `not-here`: this process holds no such open
 * socket, whether or not its lease is valid; the sender's process publishes the message, and a process that receives
 * that publication writes nothing.
 */
export type SessionRouteDelivery = 'write' | 'refuse' | 'not-here';

/** Asked with the session's socket on this process, if it has one, before a unicast is written to it. No read is made. */
export type DecideSessionRouteDelivery = (
    connection: Pick<ConnectionContext, 'id' | 'generationId' | 'isOpen'> | undefined
) => SessionRouteDelivery;
