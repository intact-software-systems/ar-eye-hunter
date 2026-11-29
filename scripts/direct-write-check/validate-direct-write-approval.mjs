import { hasConcreteText, hasMeaningfulText } from '../test-structure-coupling-interaction-requirement.mjs';

/** The day the maintainer made the rule: no answer given before it was asked under "Writes outside AppInbox". */
export const DIRECT_WRITE_RULE_DATE = '2026-11-27';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;
const QUESTION_ISSUE = 'question must be the question word for word, not placeholder text';

/**
 * The maintainer's answer to a question asked under "Writes outside AppInbox", as an approved store or an exception
 * holds it: the question word for word, every option with its description, one of them naming AppInbox as the path,
 * the recommended option and the answer among them, what AppInbox would cost, and the date. Returns every issue.
 */
export function validateDirectWriteApproval(approval) {
    if (!isRecord(approval)) {
        return ['approval must be an object holding the question and its answer'];
    }
    const options = toOptions(approval.options);
    const namesAppInbox = options.some((option) => /AppInbox/u.test(option.label.replaceAll('outside AppInbox', '')));
    const hasCost = approval.costOfAppInbox === 'not measured' || hasConcreteText(approval.costOfAppInbox);
    return [
        ...validateApprovalQuestion(approval.question),
        ...validateOptionList(approval.options, options),
        ...(namesAppInbox ? [] : ['one option must name AppInbox as the path']),
        ...validateChosenLabels(approval, options),
        ...(hasCost ? [] : ['costOfAppInbox must be a measurement or exactly "not measured"']),
        ...validateAnswerDate(approval.answeredOn)
    ];
}

/**
 * A later ruling an exception rides on, such as its scope: its topic, the question word for word, every option, the
 * recommended one and the answer among them, and the date. It need not name AppInbox; its parent approval does.
 */
export function validateDirectWriteRuling(ruling) {
    if (!isRecord(ruling)) {
        return ['a ruling must be an object holding its topic, question and answer'];
    }
    const options = toOptions(ruling.options);
    return [
        ...(hasMeaningfulText(ruling.topic) ? [] : ['topic must name the question the ruling answers']),
        ...(hasConcreteText(ruling.question) ? [] : [QUESTION_ISSUE]),
        ...validateOptionList(ruling.options, options),
        ...validateChosenLabels(ruling, options),
        ...validateAnswerDate(ruling.answeredOn)
    ];
}

export function isIsoDate(value) {
    return typeof value === 'string' && ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function isConcreteTextList(value, minimum) {
    return Array.isArray(value) && value.length >= minimum && value.every(hasConcreteText);
}

export function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One issue for each id that more than one entry of a registry list carries. */
export function validateUniqueIdentities(listName, entries) {
    const counts = new Map();
    for (const entry of entries) {
        counts.set(entry?.id, (counts.get(entry?.id) ?? 0) + 1);
    }
    return [...counts]
        .filter(([, count]) => count > 1)
        .map(([id, count]) => `${listName} ${id}: the identity is registered ${count} times`);
}

function validateApprovalQuestion(question) {
    if (!hasConcreteText(question)) {
        return [QUESTION_ISSUE];
    }
    return question.includes('outside AppInbox') ? [] : ['the question must contain "outside AppInbox"'];
}

function validateOptionList(listed, options) {
    return Array.isArray(listed) && listed.length >= 2 && options.length === listed.length
        ? []
        : ['options must list at least two options word for word, each { label, description }'];
}

function validateChosenLabels(answered, options) {
    const labels = options.map((option) => option.label);
    return [
        ...(labels.includes(answered.recommended) ? [] : ['recommended must be the label of one of the options']),
        ...(labels.includes(answered.answer) ? [] : ['answer must be the label of one of the options, word for word'])
    ];
}

/** Each option as asked: a label, which may be short ("Not now"), and the description shown under it. */
function toOptions(listed) {
    return (Array.isArray(listed) ? listed : []).filter((option) =>
        isRecord(option) && hasMeaningfulText(option.label) && hasConcreteText(option.description)
    );
}

function validateAnswerDate(answeredOn) {
    if (!isIsoDate(answeredOn)) {
        return ['answeredOn must be an ISO date (YYYY-MM-DD)'];
    }
    return answeredOn < DIRECT_WRITE_RULE_DATE
        ? [`answeredOn must not be before ${DIRECT_WRITE_RULE_DATE}, the day the rule was made`]
        : [];
}
