import { SELF, type ObjectRule } from '../rules/object-rule.ts';
import type { sounds } from '../rules/rule-actions.ts';
import type { WorldObject } from '../world/fjord-world.ts';

export const abilities = [
    'Drive',
    'Fly',
    'Float',
    'Light up',
    'Play sound',
    'Bounce',
    'Open and close',
    'Follow',
    'Move',
    'Pick up',
    'Teleport',
    'Spin'
] as const;
export type Ability = typeof abilities[number];

export const nearbyRadius = 4;
export interface AbilitySettings {
    readonly enabled: readonly Ability[];
    readonly rideable?: boolean;
    readonly moveNearby?: true;
    readonly horn: boolean;
    readonly lights: boolean;
    readonly sound: typeof sounds[number];
    readonly strength: number;
    readonly axis: 'x' | 'y' | 'z';
    readonly spin: number;
    readonly destination: string;
    readonly route: readonly { x: number; z: number; }[];
}
export const defaults: AbilitySettings = {
    enabled: [],
    horn: true,
    lights: true,
    sound: 'Bell',
    strength: 6,
    axis: 'y',
    spin: 45,
    destination: '',
    route: []
};

// Keep the stored action name stable across shared worlds and older files.
export function abilityLabel(name: string) {
    return name === 'Bounce' ? 'Springboard' : name;
}

export function isTravelControl(name: Ability | undefined) {
    return name === 'Drive' || name === 'Fly';
}

export function controlsMotion(name: Ability) {
    return isTravelControl(name) || name === 'Float';
}

export function movesCreation(name: Ability) {
    return !['Light up', 'Play sound', 'Bounce', 'Teleport'].includes(name);
}

export function hasNonSwimmingMotion(item: WorldObject) {
    return !!item.behavior || !!item.abilities?.enabled.some(movesCreation);
}

export function setAbility(item: WorldObject, name: Ability, on: boolean): WorldObject {
    const settings = item.abilities ?? defaults;
    const enabled = on ? [...new Set([...settings.enabled, name])] : settings.enabled.filter((entry) => entry !== name);
    if (!enabled.length) {
        const { abilities: removed, ...rest } = item;
        return rest;
    }
    if (!on && name === 'Move') {
        const { rideable, moveNearby, ...remaining } = settings;
        return { ...item, abilities: { ...remaining, enabled } };
    }
    return { ...item, abilities: { ...settings, enabled } };
}

export function abilityConflict(item: WorldObject): string {
    const enabled = item.abilities?.enabled ?? [];
    if (item.abilities?.moveNearby && !enabled.includes('Move')) {
        return 'Draw a Move path before adding a distance condition.';
    }
    if (item.abilities?.rideable && (!enabled.includes('Move') || item.behavior)) {
        return 'A rider needs a Move path without another behaviour.';
    }
    const control = enabled.find(controlsMotion);
    const owners = enabled.filter((name) => movesCreation(name) && !controlsMotion(name));
    if (control) {
        owners.unshift(control);
    }
    if (owners.length > 1) {
        return owners[0] + ' and ' + owners[1] + ' both move this creation. Remove one to continue.';
    }
    for (const rule of item.rules) {
        if (rule.trigger !== 'Interact') {
            continue;
        }
        for (const action of rule.actions) {
            if (
                owners.length && (action.target === SELF || action.target === item.id) &&
                ['Drive', 'Toggle open', 'Open', 'Close'].includes(action.kind)
            ) {
                return owners[0] + ' conflicts with ' + action.kind + '. Edit the Interact rule or remove the ability.';
            }
        }
    }
    return '';
}

export function abilityRules(item: WorldObject): ObjectRule[] {
    const settings = item.abilities;
    if (!settings) {
        return [];
    }
    const rules: ObjectRule[] = [];
    const controls = settings.enabled.some(controlsMotion);
    if (settings.rideable) {
        rules.push({ id: 'ride', trigger: 'Interact', actions: [{ kind: 'Drive', target: SELF }] });
    }
    if (controls) {
        rules.push({ id: 'control', trigger: 'Interact', actions: [{ kind: 'Drive', target: SELF }] });
        if (settings.horn) {
            rules.push({
                id: 'horn',
                trigger: 'Honk input',
                actions: [{ kind: 'Play sound', sound: 'Horn', target: SELF }]
            });
        }
        if (settings.lights) {
            rules.push({ id: 'lights', trigger: 'Lights input', actions: [{ kind: 'Flash lights', target: SELF }] });
        }
    }
    for (const name of settings.enabled) {
        if (name === 'Open and close') {
            rules.push({ id: 'gate', trigger: 'Interact', actions: [{ kind: 'Toggle open', target: SELF }] });
        }
        if (name === 'Play sound') {
            rules.push({
                id: 'sound',
                trigger: 'Interact',
                actions: [{ kind: 'Play sound', target: SELF, sound: settings.sound }]
            });
        }
        if (name === 'Light up' || name === 'Pick up' || name === 'Bounce' || name === 'Teleport') {
            rules.push({
                id: name,
                trigger: name === 'Bounce' || name === 'Teleport' ? 'Touch begins' : 'Interact',
                actions: [{ kind: name, target: SELF }]
            });
        }
    }
    return rules;
}
