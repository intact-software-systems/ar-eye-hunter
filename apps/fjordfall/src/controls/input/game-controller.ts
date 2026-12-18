interface ControllerState {
    readonly index: number;
    readonly axes: readonly number[];
    readonly buttons: readonly Pick<GamepadButton, 'pressed' | 'value'>[];
}

interface ControllerActions {
    readonly lookX: number;
    readonly lookY: number;
    readonly interact: boolean;
    readonly lights: boolean;
    readonly honk: boolean;
    readonly camera: boolean;
}

export class GameController {
    private slot?: number;
    private ready = false;
    private readonly held = new Set<number>();
    private readonly edges = new Set<number>();
    sideways = 0;
    forward = 0;
    pedals: number | undefined;
    lift = 0;
    lookX = 0;
    lookY = 0;
    get connected() {
        return this.slot !== undefined;
    }

    clear() {
        this.slot = undefined;
        this.ready = false;
        this.held.clear();
        this.edges.clear();
        this.sideways = 0;
        this.forward = 0;
        this.pedals = undefined;
        this.lift = 0;
        this.lookX = 0;
        this.lookY = 0;
    }

    poll(seconds: number) {
        if (!navigator.getGamepads) {
            this.clear();
            return;
        }
        let pads: ReturnType<Navigator['getGamepads']>;
        try {
            pads = navigator.getGamepads();
        }
        catch {
            this.clear();
            return;
        }
        const pad = pads.find((device) => device?.connected && device.mapping === 'standard');
        this.update(pad ?? undefined, seconds);
    }

    update(pad: ControllerState | undefined, seconds: number) {
        if (!pad || pad.index !== this.slot) {
            this.clear();
        }
        if (!pad) {
            return;
        }
        this.slot = pad.index;
        const { buttons, axes } = pad;
        const x = computeAxis(axes[0]);
        const y = computeAxis(axes[1]);
        const right = computeAxis(axes[2]);
        const down = computeAxis(axes[3]);
        const brake = computeTrigger(buttons[6]?.value);
        const gas = computeTrigger(buttons[7]?.value);

        // Returning to Play must never apply an input that was held in a menu.
        if (!this.ready) {
            this.ready = !(buttons.some((button, i) =>
                i < 6 && button.pressed
            ) || brake || gas || x || y || right || down);
            return;
        }

        this.updateFaceButtons(buttons);
        this.forward = -y;
        this.sideways = x;
        this.pedals = gas > 0 || brake > 0 ? gas - brake : undefined;
        this.lift = Number(!!buttons[5]?.pressed) - Number(!!buttons[4]?.pressed);
        const angle = Math.min(.1, Math.max(0, seconds)) * 2;
        this.lookX = right * angle;
        this.lookY = down * angle;
    }

    private updateFaceButtons(buttons: ControllerState['buttons']) {
        for (let i = 0; i < 4; i++) {
            if (!buttons[i]?.pressed) {
                this.held.delete(i);
            }
            else if (!this.held.has(i)) {
                this.held.add(i);
                this.edges.add(i);
            }
        }
    }

    take(): ControllerActions {
        const lookX = this.lookX;
        const lookY = this.lookY;
        this.lookX = 0;
        this.lookY = 0;
        return {
            lookX,
            lookY,
            interact: this.edges.delete(0),
            lights: this.edges.delete(1),
            honk: this.edges.delete(2),
            camera: this.edges.delete(3)
        };
    }
}

function computeAxis(value: number) {
    if (!Number.isFinite(value) || Math.abs(value) <= .16) {
        return 0;
    }
    return Math.sign(value) * Math.min(1, (Math.abs(value) - .16) / .84);
}

function computeTrigger(value: number) {
    return Number.isFinite(value) && value > .05 ? Math.min(1, value) : 0;
}
