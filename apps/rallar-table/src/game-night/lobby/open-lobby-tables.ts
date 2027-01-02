import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { requestTable } from '../../party/request-table.ts';

/**
 * Asks the table server for the lobby. A server that started anew knows the lobby and its rounds only after this, and
 * it answers only a guest who is present in the lobby.
 */
export function openLobbyTables(lobbyId: string, signal?: AbortSignal): Promise<ApiJsonValue> {
    return requestTable<ApiJsonValue>('/table-round', { kind: 'lobby', lobbyId }, signal);
}
