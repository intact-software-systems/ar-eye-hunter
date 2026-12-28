import type { TournamentView } from './roster.ts';

export const modes = ['auto', 'bracket', 'both', 1, 2] as const;
export type ScreenMode = typeof modes[number];

export interface TournamentScreen {
    readonly view: TournamentView;
    readonly mode: ScreenMode;
    readonly invitation: string | null;
}

export interface ScreenCommand {
    readonly type: 'screen';
    readonly mode: ScreenMode;
    readonly invitation: string | null;
}
