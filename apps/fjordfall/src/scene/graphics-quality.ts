export const qualities = ['Automatic', 'Low', 'Medium', 'High', 'Ultra'] as const;
export type Quality = typeof qualities[number];

export class GraphicsQuality {
    choice: Quality = 'Automatic';
    fineCurves = false;
    limited = false;
    private automatic: 0 | 1 | 2 | 3 = 1;
    private slow = 0;
    private fast = 0;
    private cooldown = 0;
    get level() {
        if (this.choice === 'Automatic') {
            return this.limited ? 0 : this.automatic;
        }
        return this.choice === 'Low' ? 0 : this.choice === 'Medium' ? 1 : this.choice === 'High' ? 2 : 3;
    }
    choose(choice: Quality) {
        this.choice = choice;
        this.fast = this.slow = this.cooldown = 0;
    }
    recover() {
        this.fineCurves = false;
        this.choose('Automatic');
        this.automatic = 0;
        this.cooldown = 5;
    }
    frame(seconds: number) {
        if (this.choice !== 'Automatic' || this.limited || seconds <= 0) {
            return;
        }
        if (this.cooldown > 0) {
            this.cooldown -= seconds;
            return;
        }
        // A single long gap can be a hidden page, so no gap counts for more than half of what steps down. Ordinary frames
        // wear the count down three times as fast as slow ones build it, so uneven frames do not change the level.
        this.slow = seconds > 0.038 ? this.slow + Math.min(seconds, .5) : Math.max(0, this.slow - 3 * seconds);
        this.fast = seconds < 0.019 ? this.fast + seconds : 0;
        if (this.slow >= 1 && this.automatic > 0) {
            this.automatic = this.automatic === 3 ? 2 : this.automatic === 2 ? 1 : 0;
        }
        else if (this.fast >= 4 && this.automatic < 3) {
            this.automatic = this.automatic === 0 ? 1 : this.automatic === 1 ? 2 : 3;
        }
        else {
            return;
        }
        this.fast = this.slow = 0;
        this.cooldown = 2;
    }
}

interface Battery extends EventTarget {
    readonly level: number;
    readonly charging: boolean;
}
export function observePower(graphics: GraphicsQuality, refresh: () => void) {
    const device = navigator as Navigator & {
        getBattery?: () => Promise<Battery>;
        connection?: { saveData?: boolean; };
    };
    const limited = device.connection?.saveData === true || device.hardwareConcurrency <= 2;
    const abort = new AbortController();
    graphics.limited = limited;
    void device.getBattery?.().then((battery) => {
        if (abort.signal.aborted) {
            return;
        }
        const update = () => {
            graphics.limited = limited || (!battery.charging && battery.level <= 0.2);
            refresh();
        };
        battery.addEventListener('chargingchange', update, { signal: abort.signal });
        battery.addEventListener('levelchange', update, { signal: abort.signal });
        update();
    }).catch(() => {/* Battery telemetry is optional. */});
    return () => abort.abort();
}
