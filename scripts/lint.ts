import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Type-aware ESLint retains each TypeScript project in memory. Give workspaces independent
// processes so that one project can be collected before the next starts, without relaxing any rules.
export function lintBatches(root: string): string[][] {
    const workspaces = ['apps', 'packages'].flatMap((parent) =>
        readdirSync(join(root, parent), { withFileTypes: true })
            .filter((entry) => entry.isDirectory() && existsSync(join(root, parent, entry.name, 'package.json')))
            .map((entry) => `${parent}/${entry.name}`)
            .sort(),
    );
    workspaces.push('e2e');
    return [
        ...workspaces.map((workspace) => [workspace]),
        // Scan everything else, including root scripts, infra and non-workspace files under apps/packages.
        ['.', ...workspaces.flatMap((workspace) => ['--ignore-pattern', `${workspace}/**`])],
    ];
}

if (import.meta.main) {
    const root = join(import.meta.dirname, '..');
    const eslint = join(root, 'node_modules', 'eslint', 'bin', 'eslint.js');
    for (const args of lintBatches(root)) {
        console.log(`Linting ${args[0] ?? '.'}...`);
        const result = spawnSync(process.execPath, ['--max-old-space-size=6144', eslint, ...args], {
            cwd: root,
            stdio: 'inherit',
        });
        if (result.error) throw result.error;
        if (result.status !== 0) {
            console.error(`ESLint failed for ${args[0] ?? '.'}${result.signal ? ` (${result.signal})` : ''}.`);
            process.exitCode = result.status ?? 1;
            break;
        }
    }
}
