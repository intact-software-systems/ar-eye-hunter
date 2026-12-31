import { rename, writeFile } from 'node:fs/promises';

/** The file is at `path` only once it is whole, so a run that is ended while it writes leaves no result. */
export async function writeWholeFile(path: string, text: string): Promise<void> {
    const partPath = `${path}.part`;
    await writeFile(partPath, text);
    await rename(partPath, path);
}
