import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { EngineProcess } from './engine-process';
import { MAX_OPERATOR_OUTPUT_CHARS, runOperatorCommand } from './operator-command';

const ENGINE = {
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', ENGINE_NAME: 'beside' },
} as unknown as EngineProcess;

describe('runOperatorCommand', () => {
    it("runs with the engine's environment and keeps both streams", async () => {
        const run = await runOperatorCommand(
            { command: 'echo "out $ENGINE_NAME"; echo err >&2; exit 11', cwd: tmpdir() },
            ENGINE,
        );
        expect(run.code).toBe(11);
        expect(run.output).toContain('out beside');
        expect(run.output).toContain('err');
    });

    it('caps the output it keeps', async () => {
        const run = await runOperatorCommand(
            { command: 'head -c 600000 /dev/zero | tr "\\0" x', cwd: tmpdir() },
            ENGINE,
        );
        expect(run.code).toBe(0);
        expect(run.output.length).toBeLessThan(MAX_OPERATOR_OUTPUT_CHARS + 128 * 1024);
    });

    it('kills a command that runs past the timeout', async () => {
        const run = await runOperatorCommand({ command: 'sleep 30', cwd: tmpdir() }, ENGINE, 200);
        expect(run.code).toBeNull();
    });

    it('rejects when the command cannot be started', async () => {
        await expect(
            runOperatorCommand({ command: 'true', cwd: join(tmpdir(), 'no-such-directory-here') }, ENGINE),
        ).rejects.toThrow();
    });
});
