import type { PendingDisplay } from '../game-night/display/display-view.ts';

export interface LiveStation {
    readonly status: 'live';
    readonly station: 1 | 2;
    readonly title: string;
}

export type StationView = PendingDisplay | LiveStation | { readonly status: 'revoked'; };
