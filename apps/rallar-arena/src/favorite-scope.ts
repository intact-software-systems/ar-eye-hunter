import {
    createContext,
    useContext,
    useLayoutEffect,
    type Dispatch,
    type SetStateAction
} from 'react';

import type { AuthSession } from '@shared/api/api-config.ts';
import type { StateScope } from '@shared/api/state-types.ts';

export interface FavoriteSource {
    readonly gameKey: string;
    readonly title: string;
    readonly scope: string;
    readonly username: string | undefined;
}

interface FavoriteAccount extends StateScope {
    readonly baseUrl: string;
    readonly clientId: string;
}

interface FavoriteProfileProps extends StateScope {
    readonly baseUrl: string;
    readonly gameKey: string;
    readonly title: string;
    readonly session: AuthSession | undefined;
}

export const FavoriteSources = createContext<Dispatch<SetStateAction<readonly FavoriteSource[]>> | undefined>(
    undefined
);

export function FavoriteProfile(
    { gameKey, title, baseUrl, applicationId, workspaceId, session }: FavoriteProfileProps
) {
    const setSources = useContext(FavoriteSources);
    const username = session?.username;
    const scope = toFavoriteScope(session && { baseUrl, applicationId, workspaceId, clientId: session.clientId });
    useLayoutEffect(() => {
        const source = { gameKey, title, scope, username };
        setSources?.((current) => [...current, source]);
        return () => setSources?.((current) => current.filter((entry) => entry !== source));
    }, [gameKey, title, scope, username, setSources]);
    return null;
}

export function toFavoriteScope(account: FavoriteAccount | undefined): string {
    return account
        ? JSON.stringify([account.baseUrl, account.applicationId, account.workspaceId, account.clientId])
        : 'anonymous';
}
