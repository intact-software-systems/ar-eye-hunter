import { useEffect, useState } from 'react';

import { requestTable } from '../../party/request-table.ts';
import type { CupAssignment } from '../../tournament/cup.ts';

interface PairDisplayProps {
    readonly lobbyId: string;
    readonly stationAssignments?: readonly CupAssignment[];
}

function usePairing({ lobbyId, stationAssignments }: PairDisplayProps) {
    const [number, select] = useState(1);
    const station = stationAssignments !== undefined;
    const device = station ? 'station' : 'TV';
    const [busy, setBusy] = useState(false);
    const [message, report] = useState('');
    const [code, setCode] = useState('');
    const [lifetime] = useState(() => new AbortController());
    useEffect(() => () => lifetime.abort(), [lifetime]);

    async function submit(kind: 'pair' | 'revoke') {
        if (kind === 'revoke' && stationAssignments?.some((entry) => entry.station === number)) {
            if (!window.confirm('Disconnect station ' + number + '? Players will need to replay this match.')) {
                return;
            }
        }
        setBusy(true);
        report('');
        try {
            const command = kind === 'pair' ? { kind, lobbyId, code } : { kind, lobbyId };
            const result = await requestTable<{ ok: boolean; }>(
                station ? '/table-station' : '/table-display',
                station ? { ...command, station: number } : command,
                lifetime.signal
            );
            if (result.ok) {
                setCode('');
                report(device + (kind === 'pair' ? ' connected' : ' disconnected'));
            }
            else {
                report(
                    kind === 'pair'
                        ? 'Check the code on the ' + device + ' or request a new one.'
                        : 'Could not disconnect ' + device + '.'
                );
            }
        }
        catch {
            report('Check the ' + device + ' and your connection before trying again.');
        }
        finally {
            setBusy(false);
        }
    }

    return { number, select, station, device, busy, message, code, setCode, submit };
}

export function PairDisplay(props: PairDisplayProps) {
    const [open, setOpen] = useState(false);
    const { number, select, station, device, busy, message, code, setCode, submit } = usePairing(props);
    return (
        <div>
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Pair {device}</button>
            {open && (
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        void submit('pair');
                    }}
                >
                    <p>
                        Choose {station ? 'Shared station' : 'Show on TV'}{' '}
                        on the other screen. Only connect a display you can see.
                    </p>
                    {station && (
                        <label>
                            Station number
                            <select value={number} onChange={(event) => select(Number(event.target.value))}>
                                <option value="1">Station 1</option>
                                <option value="2">Station 2</option>
                            </select>
                        </label>
                    )}
                    <label>
                        {station ? 'Station' : 'TV'} code
                        <input
                            inputMode="numeric"
                            autoComplete="off"
                            maxLength={6}
                            pattern="[0-9]{6}"
                            required
                            value={code}
                            onChange={(event) => setCode(event.target.value)}
                        />
                    </label>
                    <button disabled={busy}>Connect {device}</button>
                    <button disabled={busy} type="button" onClick={() => submit('revoke')}>
                        Disconnect {device}
                        {station ? ' ' + number : ''}
                    </button>
                    {message && <p role="status">{message}</p>}
                </form>
            )}
        </div>
    );
}
