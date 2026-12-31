import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const eslint = join(dirname(require.resolve('eslint/package.json')), 'bin', 'eslint.js');

// Keep the full lint scope and all rules, but release TypeScript's project-service memory between workspaces.
// A single repository-wide process exceeded the six-GiB heap on the hosted runner.
const workspaces = ['apps', 'packages'];
const batches = [
    ['.', ...workspaces.flatMap((directory) => ['--ignore-pattern', `${directory}/*/**`])],
    ...workspaces.flatMap((directory) =>
        readdirSync(join(root, directory), { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => [join(directory, entry.name)]),
    ),
];

for (const batch of batches) {
    console.log(`Linting ${batch[0] ?? 'workspace'}`);
    const result = spawnSync(process.execPath, ['--max-old-space-size=6144', eslint, ...batch], {
        cwd: root,
        stdio: 'inherit',
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
}
