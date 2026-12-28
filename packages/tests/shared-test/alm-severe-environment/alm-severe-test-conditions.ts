import {
    createAlmSevereConditions,
    type AlmSevereCondition,
    type AlmSevereConditionName
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';

/** One of the profile's conditions, at an entry limit that admits all but the one past it. */
export function toAlmSevereTestCondition(conditionName: AlmSevereConditionName): AlmSevereCondition {
    const condition = createAlmSevereConditions({ maxRoundTripMs: 868 }).find(({ name }) => name === conditionName);
    if (condition === undefined) {
        throw new Error(`The profile has no ${conditionName} condition.`);
    }
    return condition;
}
