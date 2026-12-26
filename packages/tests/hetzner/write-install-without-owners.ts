import { writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Writes an `install` command that leaves out the owners, which only root can give; it logs them with the target. */
export async function writeInstallWithoutOwners(binDirectory: string, ownersLog: string): Promise<void> {
    await writeFile(
        path.join(binDirectory, 'install'),
        `#!/usr/bin/env bash
arguments=() owners=""
while (($#)); do
	case "$1" in
	-o | -g) owners+="$1 $2 "; shift 2 ;;
	*) arguments+=("$1"); shift ;;
	esac
done
printf '%s%s\\n' "\${owners}" "\${arguments[-1]}" >>"${ownersLog}"
exec /usr/bin/install "\${arguments[@]}"
`,
        { mode: 0o755 }
    );
}
