import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lintBatches } from './lint.ts';

const require = createRequire(import.meta.url);
const eslint = join(dirname(require.resolve('eslint/package.json')), 'bin', 'eslint.js');

interface Finding {
    readonly filePath: string;
    readonly messages: readonly { readonly ruleId: string | null }[];
}

describe('workspace-isolated ESLint', () => {
    it('checks exactly the same files and reports the same violations as eslint .', () => {
        const repo = mkdtempSync(join(tmpdir(), 'lint-batches-'));
        const write = (path: string, content: string): void => {
            mkdirSync(dirname(join(repo, path)), { recursive: true });
            writeFileSync(join(repo, path), content);
        };
        const run = (args: readonly string[]): readonly Finding[] => {
            const result = spawnSync(process.execPath, [eslint, ...args, '--format', 'json'], {
                cwd: repo,
                encoding: 'utf8',
            });
            expect(result.error).toBeUndefined();
            expect(result.status, result.stderr).toBeLessThan(2);
            const findings = JSON.parse(result.stdout) as readonly Finding[];
            expect(result.status).toBe(findings.some((finding) => finding.messages.length > 0) ? 1 : 0);
            return findings;
        };
        const summarize = (findings: readonly Finding[]) =>
            findings
                .map((finding) => [
                    relative(repo, finding.filePath),
                    ...finding.messages.map((message) => message.ruleId),
                ])
                .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

        try {
            write(
                'eslint.config.mjs',
                "export default [{ ignores: ['**/dist/**'] }, { rules: { 'no-eval': 'error' } }];\n",
            );
            for (const path of [
                'root.js',
                'scripts/tool.mjs',
                'infra/tool.js',
                'e2e/test.js',
                'apps/direct.js',
                'packages/direct.js',
                'apps/dashboard/src/main.js',
                'apps/future/test.js',
                'packages/ui/src/main.js',
            ]) {
                write(path, 'eval("violation");\n');
            }
            write('packages/ui/src/clean.js', 'export const value = 1;\n');
            write('apps/dashboard/dist/generated.js', 'eval("ignored");\n');
            write('packages/empty/README.md', '# Not a lintable file\n');
            write('packages/ignored/dist/generated.js', 'eval("ignored");\n');
            write('packages/ui/node_modules/dependency/index.js', 'eval("ignored");\n');

            const whole = summarize(run(['.']));
            const split = summarize(lintBatches(repo).flatMap(run));
            expect(split).toEqual(whole);
            expect(whole.filter((finding) => finding.includes('no-eval'))).toHaveLength(9);
            expect(whole).toContainEqual([join('packages', 'ui', 'src', 'clean.js')]);
        } finally {
            rmSync(repo, { recursive: true, force: true });
        }
    }, 30_000);
});
