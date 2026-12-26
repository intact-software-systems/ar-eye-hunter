/**
 * `compress` is the server's context and `decompress` the client's. `shared` keeps none between messages;
 * `dedicated` keeps one per connection.
 */
export const SOCKET_COMPRESSION_MODES = {
    off: false,
    reset: { compress: 'shared', decompress: 'shared' },
    'context-down': { compress: 'dedicated', decompress: 'shared' },
    'context-both': { compress: 'dedicated', decompress: 'dedicated' }
} as const;

export type SocketCompressionMode = keyof typeof SOCKET_COMPRESSION_MODES;
