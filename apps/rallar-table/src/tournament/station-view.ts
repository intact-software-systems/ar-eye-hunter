import type { PendingDisplay } from '../game-night/display/display-view.ts';

import type { AssignmentView } from './cup.ts';

export interface LiveStation {
    readonly assignment: AssignmentView | null;
    readonly labels: readonly string[];
    readonly error: string | null;
    readonly status: 'live';
    readonly station: 1 | 2;
    readonly title: string;
}

export type StationView = PendingDisplay | LiveStation | { readonly status: 'revoked'; };
