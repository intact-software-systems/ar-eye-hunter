import type { TournamentView } from './roster.ts';
import { modes, type ScreenMode } from './screen.ts';
import type { TournamentActions } from './use-tournament.ts';

interface ScreenProps extends Pick<TournamentActions, 'submit'> {
    readonly invitationSecret: string | null;
    readonly view: TournamentView;
}

export function ScreenControls({ view, submit, invitationSecret }: ScreenProps) {
    function change(mode: ScreenMode, show: boolean) {
        void submit({ type: 'screen', mode, invitation: show ? invitationSecret : null });
    }
    return (
        <div className="night-actions">
            <label>
                TV view
                <select
                    value={view.mode}
                    onChange={(event) => {
                        const mode = modes.find((value) => String(value) === event.target.value);
                        if (mode) {
                            change(mode, view.showingInvitation);
                        }
                    }}
                >
                    <option value="auto">Auto</option>
                    <option value="bracket">Bracket</option>
                    <option value="both">Both tables</option>
                    <option value="1">Feature Table 1</option>
                    <option value="2">Feature Table 2</option>
                </select>
            </label>
            {!view.cup && (view.showingInvitation || invitationSecret !== null) && (
                <button onClick={() => change(view.mode, !view.showingInvitation)}>
                    {view.showingInvitation ? 'Hide' : 'Show'} join QR
                </button>
            )}
        </div>
    );
}
