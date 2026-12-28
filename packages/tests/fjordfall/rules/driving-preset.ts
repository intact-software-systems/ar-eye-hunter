import { SELF, type ObjectRule } from '../../../../apps/fjordfall/src/rules/object-rule.ts';

export const drivingPreset: readonly ObjectRule[] = [
    { id: 'drive', trigger: 'Interact', actions: [{ kind: 'Drive', target: SELF }] },
    { id: 'horn', trigger: 'Honk input', actions: [{ kind: 'Play sound', sound: 'Horn', target: SELF }] },
    { id: 'lights', trigger: 'Lights input', actions: [{ kind: 'Flash lights', target: SELF }] }
];
