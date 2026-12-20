import Ajv from 'ajv';

import type { SurfaceFinish } from '../../drawing/palette.ts';
import { readPresetFile } from '../../library/local-presets.ts';
import { finishFields, record } from '../../world/geometry/is-world-shape.ts';

export interface FinishFile extends SurfaceFinish {
    readonly format: 'fjordfall-finish-v1';
    readonly name: string;
}
export const isFinishFile = new Ajv({ strict: true }).compile<FinishFile>(record({
    format: { const: 'fjordfall-finish-v1' },
    name: { type: 'string', maxLength: 40, pattern: '\\S' },
    ...finishFields
}));
export function readFinishFile(file: Pick<File, 'size' | 'text'>) {
    return readPresetFile(file, 'finish', isFinishFile);
}
