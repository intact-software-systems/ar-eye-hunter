export const CLIENT_STATE_PRINCIPALS_NAMESPACE = 'client-state:principals';
export const CLIENT_STATE_INSTANCES_NAMESPACE = 'client-state:instances';
export const CLIENT_STATE_SESSIONS_NAMESPACE = 'client-state:sessions';
export const CLIENT_STATE_IDEMPOTENT_NAMESPACE = 'client-state:idempotent';
// Each of these two holds one stored shape. A changed shape takes a new namespace: no reader meets the former rows, which
// expire unread, and every row a reader meets that does not decode is corruption.
export const CLIENT_STATE_WS_CONNECTION_HOLDERS_NAMESPACE = 'client-state:ws-generation-holders';
export const CLIENT_STATE_WS_CONNECTION_CLOSE_GUARDS_NAMESPACE = 'client-state:ws-connection-close-guards';
