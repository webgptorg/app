import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lintBatches } from './lint.ts';

describe('lint batches', () => {
    it('isolates workspaces while preserving a catch-all for every other file', () => {
        const root = mkdtempSync(join(tmpdir(), 'ptbk-lint-'));
        try {
            for (const dir of ['apps/z', 'apps/a', 'packages/b', 'packages/non-workspace', 'e2e']) {
                mkdirSync(join(root, dir), { recursive: true });
                if (dir !== 'packages/non-workspace') writeFileSync(join(root, dir, 'package.json'), '{}');
            }
            expect(lintBatches(root)).toEqual([
                ['apps/a'],
                ['apps/z'],
                ['packages/b'],
                ['e2e'],
                [
                    '.',
                    '--ignore-pattern',
                    'apps/a/**',
                    '--ignore-pattern',
                    'apps/z/**',
                    '--ignore-pattern',
                    'packages/b/**',
                    '--ignore-pattern',
                    'e2e/**',
                ],
            ]);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
