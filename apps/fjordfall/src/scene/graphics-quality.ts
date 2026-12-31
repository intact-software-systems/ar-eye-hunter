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
    private sinceGap = Infinity;
    get level() {
        if (this.choice === 'Automatic') {
            return this.limited ? 0 : this.automatic;
        }
        return this.choice === 'Low' ? 0 : this.choice === 'Medium' ? 1 : this.choice === 'High' ? 2 : 3;
    }
    choose(choice: Quality) {
        this.choice = choice;
        this.fast = this.slow = this.cooldown = 0;
        this.sinceGap = Infinity;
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
        // One gap of over a second can be a hidden page. Another within a second of ordinary frames is a slow device.
        const alone = seconds > 1 && this.sinceGap >= 1;
        this.sinceGap = seconds > 1 ? 0 : this.sinceGap + seconds;
        if (alone) {
            return;
        }
        if (this.cooldown > 0) {
            this.cooldown -= seconds;
            return;
        }
        this.slow = seconds > 0.038 ? this.slow + seconds : 0;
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
