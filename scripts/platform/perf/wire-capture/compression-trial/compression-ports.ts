import type { SocketCompressionMode } from './socket-compression-modes.ts';

/** Every API names this as its own address, so the pages always pass through the proxy. */
export const PROXY_PORT = 18090;
export const PROXY_URL = `http://localhost:${PROXY_PORT}`;
export const API_PORTS: Record<SocketCompressionMode, number> = {
    off: 18101,
    reset: 18102,
    'context-down': 18103,
    'context-both': 18104
};
export const STATS_PORTS: Record<SocketCompressionMode, number> = {
    off: 18201,
    reset: 18202,
    'context-down': 18203,
    'context-both': 18204
};
