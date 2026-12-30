import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);

// Based on the workspace isolation in PR #529. Keep the same root config and cwd,
// but let each process release its TypeScript project-service memory on exit.
export function lintBatches(repo: string): readonly (readonly string[])[] {
    const directories = ['apps', 'packages'].flatMap((parent) =>
        readdirSync(join(repo, parent), { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => `${parent}/${entry.name}`)
            .sort(),
    );
    // The complement includes root files, e2e, scripts, infra, and files directly under apps/ or packages/.
    // Exclude only the directories we actually pass to a separate ESLint process.
    return [
        ['.', ...directories.flatMap((directory) => ['--ignore-pattern', `${directory}/**`])],
        ...directories.map((directory) => [directory, '--no-error-on-unmatched-pattern']),
    ];
}

function lint(): void {
    const eslint = join(dirname(require.resolve('eslint/package.json')), 'bin', 'eslint.js');
    const metrics = new URL('./lint-metrics.ts', import.meta.url).href;
    const start = performance.now();

    for (const batch of lintBatches(root)) {
        console.log(`Linting ${batch[0] ?? 'workspace'}`);
        const result = spawnSync(
            process.execPath,
            ['--max-old-space-size=6144', '--import', metrics, eslint, ...batch],
            {
                cwd: root,
                stdio: 'inherit',
            },
        );
        if (result.error) throw result.error;
        if (result.status !== 0) process.exit(result.status ?? 1);
    }
    console.log(`ESLint total: ${((performance.now() - start) / 1000).toFixed(1)} s`);
}

if (import.meta.main) lint();
