import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';

/** One issue of a point, under the path of the field it is about: the family's validators all state theirs so. */
export function toPublicationWorkloadIssue(path: string, code: string, message: string): RallarValidationIssue {
    return { path, code, message };
}
