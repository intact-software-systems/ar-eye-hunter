import { useEffect, useState } from 'react';
import type { Waypoint } from '../../play/exploration-map.ts';
import type { MapPin, PinChange } from '../../play/map-pins.ts';
import { savedPins } from '../../world/build/saved-pins.ts';
import type { FjordWorld, GroundPoint } from '../../world/fjord-world.ts';

function asPlace(pin: MapPin): Waypoint {
    return { name: '★ ' + pin.name, x: pin.x, z: pin.z, pin: pin.id };
}
export function usePins(world: FjordWorld) {
    const [pins, setPins] = useState<readonly Waypoint[]>([]);
    const [busy, setBusy] = useState(true);
    const [error, report] = useState('');
    useEffect(() => {
        let active = true;
        savedPins(world).then((result) => {
            if (active && typeof result !== 'string') {
                setPins(result.map(asPlace));
            }
        }).catch(() => {
            if (active) {
                report('Cannot load saved pins. You can still use the map.');
            }
        }).finally(() => {
            if (active) {
                setBusy(false);
            }
        });
        return () => {
            active = false;
        };
    }, [world]);
    async function change(action: PinChange) {
        if (busy) {
            return;
        }
        setBusy(true);
        report('');
        try {
            const result = await savedPins(world, action);
            if (typeof result === 'string') {
                return result;
            }
            const places = result.map(asPlace);
            setPins(places);
            return places;
        }
        catch {
            return 'Could not save pins on this device. Try again.';
        }
        finally {
            setBusy(false);
        }
    }
    return { pins, busy, error, change };
}

interface Props {
    readonly here: GroundPoint;
    readonly selected?: Waypoint;
    readonly state: ReturnType<typeof usePins>;
    readonly choose: (point?: Waypoint) => void;
}
export function PinControls({ here, selected, state, choose }: Props) {
    const [editing, edit] = useState(false);
    const [name, setName] = useState('');
    const { busy, change } = state;
    const [issue, warn] = useState('');
    async function save() {
        const point = selected ?? here;
        const id = crypto.randomUUID();
        const result = await change({ save: { id, name, x: point.x, z: point.z } });
        if (typeof result === 'string') {
            warn(result);
        }
        else if (result) {
            choose(result.find((p) => p.pin === id));
            edit(false);
        }
    }
    async function remove(id: string) {
        const result = await change({ remove: id });
        if (typeof result === 'string') {
            warn(result);
        }
        else if (result) {
            choose();
            edit(false);
        }
    }
    const pin = selected?.pin;
    return (
        <>
            {state.error && <small role="alert">{state.error}</small>}
            {editing && issue && <small role="alert">{issue}</small>}
            {!editing
                ? (
                    <button
                        disabled={busy}
                        onClick={() => {
                            setName('');
                            warn('');
                            edit(true);
                        }}
                    >
                        {pin ? 'Remove pin' : selected ? 'Save this spot' : 'Mark here'}
                    </button>
                )
                : pin
                ? (
                    <div className="row">
                        <button disabled={busy} onClick={() => edit(false)}>Keep pin</button>
                        <button disabled={busy} onClick={() => void remove(pin)}>Confirm removal</button>
                    </div>
                )
                : (
                    <>
                        <label>
                            Pin name<input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
                        </label>
                        <div className="row">
                            <button disabled={busy} onClick={() => edit(false)}>Cancel</button>
                            <button disabled={busy || !name.trim()} onClick={() => void save()}>Save pin</button>
                        </div>
                    </>
                )}
        </>
    );
}
