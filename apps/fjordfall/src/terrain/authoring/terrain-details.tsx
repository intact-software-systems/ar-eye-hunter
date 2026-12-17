import { ChevronDown, ChevronUp, Shuffle } from 'lucide-react';

import { DayCycle } from '../day-cycle.tsx';
import type { Terrain } from '../landscapes.ts';

interface TerrainDetailsProps {
    readonly open: boolean;
    readonly toggle: (open: boolean) => void;
    readonly seed: string;
    readonly changeSeed: (seed: string) => void;
    readonly cycle: {
        readonly minutes: Terrain['dayCycleMinutes'];
        readonly change: (minutes: Terrain['dayCycleMinutes']) => void;
    } | undefined;
}

export function validSeed(seed: string) {
    return /^\d+$/.test(seed) && Number(seed) <= 2147483647;
}

export function TerrainDetails({ open, toggle, seed, changeSeed, cycle }: TerrainDetailsProps) {
    const valid = validSeed(seed);
    function randomize() {
        const next = ((valid ? Number(seed) : 0) + 1 + Math.floor(Math.random() * 2147483647)) % 2147483648;
        changeSeed(String(next));
    }
    return (
        <>
            <button aria-expanded={open} onClick={() => toggle(!open)}>
                Details{open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
            </button>
            {open && (
                <>
                    <div className="row seed-control">
                        <label>
                            World seed<input
                                type="number"
                                min={0}
                                max={2147483647}
                                value={seed}
                                aria-invalid={!valid}
                                onChange={(e) => changeSeed(e.target.value)}
                            />
                        </label>
                        <button aria-label="Randomize seed" onClick={randomize}>
                            <Shuffle />
                        </button>
                    </div>
                    {cycle && <DayCycle {...cycle} />}
                </>
            )}
            {!valid && <small role="alert">Open Details and use a whole number from 0 to 2147483647.</small>}
        </>
    );
}
