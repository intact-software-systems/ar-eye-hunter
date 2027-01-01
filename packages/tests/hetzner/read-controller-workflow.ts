import { load } from 'js-yaml';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { formatJsonSchemaValidationErrors, validateJsonSchema } from '../../shared-test/rallar-bb-test/schema/json-schema-validation.ts';

const repoRoot = path.resolve(__dirname, '../../..');

export interface ControllerWorkflow {
    readonly jobs: {
        readonly deploy: {
            readonly steps: readonly { readonly name: string; readonly if?: string; readonly run?: string; readonly env?: Readonly<Record<string, string>>; }[];
        };
    };
}

export async function readControllerWorkflow(): Promise<ControllerWorkflow> {
    const workflow = load(await readFile(path.join(repoRoot, '.github/workflows/deploy-hetzner-controller.yml'), 'utf8'));
    const validation = validateJsonSchema({
        type: 'object',
        required: ['jobs'],
        properties: {
            jobs: {
                type: 'object',
                required: ['deploy'],
                properties: {
                    deploy: {
                        type: 'object',
                        required: ['steps'],
                        properties: {
                            steps: {
                                type: 'array',
                                items: {
                                    type: 'object',
                                    required: ['name'],
                                    properties: {
                                        name: { type: 'string' },
                                        if: { type: 'string' },
                                        run: { type: 'string' },
                                        env: { type: 'object' }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }, workflow);
    if (!validation.ok) {
        throw new Error(formatJsonSchemaValidationErrors(validation.errors));
    }
    return workflow as ControllerWorkflow;
}
