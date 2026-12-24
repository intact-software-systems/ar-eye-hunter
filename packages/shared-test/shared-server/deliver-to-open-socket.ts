import type { DecideSessionRouteDelivery } from '@shared-server/rallar-system/websocket/session-route/session-route-delivery.ts';

/**
 * The decision of a process whose every open socket is its session's connection, under a valid lease: a test's
 * process, or a workload that moves no session between its instances.
 */
export const deliverToOpenSocket: DecideSessionRouteDelivery = (connection) =>
    connection?.isOpen ? 'write' : 'not-here';
