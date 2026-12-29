/**
 * Human-facing `/bash` command for explicit local shell execution.
 * @module @deepseek-ai/dsh-command-bash
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CommandDefinitionId, CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import { executeBash } from './execute.ts'

export const name = 'command-bash'
export const inject = ['commands', 'subprocess', 'workingDirectory']

/** Configuration for direct user-invoked Bash execution. */
export interface Config {
  /** Maximum command runtime in milliseconds. */
  timeoutMs: number
  /** Per-stream in-memory output cap in bytes. */
  maxOutputBytes: number
  /** Per-stream complete-output spill cap in bytes. */
  maxSpillBytes: number
  /** Grace period for managed termination and inherited pipes. */
  graceMs: number
}

/** Validated command execution budgets. */
export const Config: z<Config> = z.object({
  timeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(120_000),
  maxOutputBytes: z.number().min(1).default(64_000),
  maxSpillBytes: z.number().min(1).default(64 * 1024 * 1024),
  graceMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(3_000),
})

/** Register direct user-invoked Bash execution. */
export function apply(ctx: Context, config: Config): void {
  const active = new Set<Promise<CommandResult>>()
  const lifecycle = new AbortController()
  const handler = (invocation: CommandInvocation): Promise<CommandResult> => {
    const signal = AbortSignal.any([invocation.signal, lifecycle.signal])
    const operation = executeBash(ctx, config, { ...invocation, signal })
    active.add(operation)
    const retire = (): void => { active.delete(operation) }
    void operation.then(retire, retire)
    return operation
  }

  ctx.effect(function* () {
    yield async () => {
      lifecycle.abort(new Error('command-bash plugin disposed'))
      await Promise.allSettled(active)
    }
    yield ctx.commands.register({
      definitionId: brandString<CommandDefinitionId>('@deepseek-ai/dsh-command-bash'),
      name: 'bash',
      description: 'Run a shell command on this computer',
      input: { hint: '<command>' },
      handler,
    })
  }, 'command-bash lifecycle')
}
