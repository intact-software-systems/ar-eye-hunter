import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { WorldObject } from '../world/fjord-world.ts';

export function actionLabelKey(world: string, item: WorldObject) {
    const interactions = item.rules.filter((rule) => rule.trigger === 'Interact').flatMap((rule) =>
        rule.actions.map((action) => action.kind)
    );
    return JSON.stringify([world, item.id, item.abilities?.enabled ?? [], interactions]);
}

export const actionIcons = ['★', '⚡', '▶', '◆', '♫', '☀', '♥', '↻'] as const;
export interface ActionLabel {
    readonly icon: typeof actionIcons[number];
    readonly name: string;
}
export function readActionLabel(value: ApiJsonValue | ActionLabel | undefined): ActionLabel | undefined {
    if (
        !value || typeof value !== 'object' || !('name' in value) || !('icon' in value) ||
        typeof value.name !== 'string'
    ) {
        return;
    }
    const icon = actionIcons.find((option) => option === value.icon);
    const name = value.name.trim();
    if (icon && name && name.length <= 24 && !/[\n\r\t]/.test(value.name)) {
        return { icon, name };
    }
}
