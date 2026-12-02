import { spawn } from 'node:child_process';

import type { EngineCommand, EngineProcess } from './engine-process';

/** How an operator command the harness ran next to an engine ended, with everything it wrote. */
export interface OperatorCommandRun {
    /** The exit status, or null when a signal ended it (the harness kills it after the timeout). */
    readonly code: number | null;
    /** stdout and stderr, interleaved as they came, capped. */
    readonly output: string;
}

export const MAX_OPERATOR_OUTPUT_CHARS = 256 * 1024;
export const OPERATOR_COMMAND_TIMEOUT_MS = 60_000;

/**
 * Runs one of the engine's operator commands (such as `unlink`) by `/bin/sh -c`, next to the running engine with its
 * environment, so it reaches the same data directory, as an operator on the server would.
 */
export function runOperatorCommand(
    command: EngineCommand,
    engine: EngineProcess,
    timeoutMs = OPERATOR_COMMAND_TIMEOUT_MS,
): Promise<OperatorCommandRun> {
    return new Promise((resolve, reject) => {
        const child = spawn('/bin/sh', ['-c', command.command], {
            cwd: command.cwd,
            env: engine.env,
            detached: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let output = '';
        const append = (chunk: Buffer): void => {
            if (output.length < MAX_OPERATOR_OUTPUT_CHARS) output += chunk.toString('utf8');
        };
        child.stdout.on('data', append);
        child.stderr.on('data', append);
        const timer = setTimeout(() => {
            if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
        }, timeoutMs);
        child.once('error', (error) => {
            clearTimeout(timer);
            reject(error);
        });
        child.once('close', (code) => {
            clearTimeout(timer);
            resolve({ code, output });
        });
    });
}
