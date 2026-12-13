import * as THREE from 'three';

import type { LayoutPlacement } from '../../packages/game-assets/layout.ts';

import type { InspectedLayout } from './inspected-layout.ts';

const invalidPose = 'Enter numbers within rendering range and a positive scale.';

export class PlacementEditor {
    private readonly panel = document.querySelector<HTMLElement>('#edit')!;
    private readonly x = document.querySelector<HTMLInputElement>('#world-x')!;
    private readonly y = document.querySelector<HTMLInputElement>('#world-y')!;
    private readonly z = document.querySelector<HTMLInputElement>('#world-z')!;
    private readonly yaw = document.querySelector<HTMLInputElement>('#yaw')!;
    private readonly scale = document.querySelector<HTMLInputElement>('#scale')!;
    private readonly feedback = document.querySelector('#invalid-pose')!;
    private readonly reset = document.querySelector<HTMLButtonElement>('#reset-placement')!;

    clear() {
        this.panel.hidden = true;
        this.panel.oninput = null;
        this.reset.onclick = null;
    }

    show(layout: InspectedLayout, original: LayoutPlacement, showPose: (placement: LayoutPlacement) => void) {
        const current = layout.toCurrentPlacement(original);
        this.panel.hidden = false;
        this.showValues(current);
        showPose(current);

        this.panel.oninput = () => {
            if (!this.acceptsPose()) {
                return;
            }
            const placement: LayoutPlacement = {
                ...original,
                translation: [this.x.valueAsNumber, this.y.valueAsNumber, this.z.valueAsNumber],
                yaw: THREE.MathUtils.degToRad(this.yaw.valueAsNumber),
                scale: this.scale.valueAsNumber
            };
            if (layout.rehearse(placement)) {
                showPose(placement);
            }
            else {
                this.feedback.textContent = invalidPose;
            }
        };
        this.reset.onclick = () => {
            layout.rehearse(original);
            this.showValues(original);
            showPose(original);
        };
    }

    private showValues(placement: LayoutPlacement) {
        const [x, y, z] = placement.translation;
        this.x.valueAsNumber = x;
        this.y.valueAsNumber = y;
        this.z.valueAsNumber = z;
        this.yaw.valueAsNumber = THREE.MathUtils.radToDeg(placement.yaw);
        this.scale.valueAsNumber = placement.scale;
        this.acceptsPose();
    }

    private acceptsPose() {
        let valid = true;
        for (const field of [this.x, this.y, this.z, this.yaw, this.scale]) {
            const value = Math.fround(field.valueAsNumber);
            const invalid = !Number.isFinite(value) || (field === this.scale && value <= 0);
            field.setAttribute('aria-invalid', String(invalid));
            if (invalid) {
                valid = false;
            }
        }
        this.feedback.textContent = valid ? '' : invalidPose;
        return valid;
    }
}
