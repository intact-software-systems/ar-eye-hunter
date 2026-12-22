import type { ClientSessionRef } from '@shared/api/client-types.ts';
import type { RuntimeStateRepositoryLike } from '../../../runtime-state/runtime-state-repository.ts';
import { CLIENT_STATE_WS_CONNECTION_CLOSE_GUARDS_NAMESPACE } from '../persistence/client-state-runtime-namespaces.ts';
import { clientStateSessionStorageKey } from '../persistence/client-state-session-storage-key.ts';
import { decodeWsConnectionCloseGuardEntry, type WsConnectionCloseGuardEntry } from './ws-connection-close-guard.ts';

export interface WsConnectionCloseGuardReader {
    /** The session's guard, expired or not: a close that updates it names the revision it holds either way. */
    readCloseGuard(session: ClientSessionRef): Promise<WsConnectionCloseGuardEntry | null>;
}

export function createWsConnectionCloseGuardReader(
    repository: Pick<RuntimeStateRepositoryLike, 'findEntry'>
): WsConnectionCloseGuardReader {
    return {
        readCloseGuard: async (session) => {
            const entry = await repository.findEntry(
                CLIENT_STATE_WS_CONNECTION_CLOSE_GUARDS_NAMESPACE,
                clientStateSessionStorageKey(session)
            );
            return entry === undefined ? null : decodeWsConnectionCloseGuardEntry(entry);
        }
    };
}
