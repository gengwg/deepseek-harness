import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-working-directory'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type { SubprocessHandle, SubprocessOutcome, SubprocessOutputRead } from '@deepseek-ai/dsh-subprocess'
import { deadline, timeoutOf } from '@deepseek-ai/dsh-timeout'
import type { Config } from './index.ts'

const TIMEOUT_REASON = 'COMMAND_BASH_TIMEOUT'
const EMPTY_READ: SubprocessOutputRead = { text: '', nextOffset: 0, lossy: false }

function streamText(output: SubprocessOutputRead): string {
  if (!output.lossy) return output.text
  const notice = `[output truncated; full output: ${output.spillPath ?? '(unavailable)'}]`
  return output.text.length === 0 ? notice : `${output.text}\n${notice}`
}

function renderResult(
  running: SubprocessHandle | undefined,
  outcome: SubprocessOutcome | undefined,
  timedOut: boolean,
  aborted: boolean,
  timeoutMs: number,
): string {
  const stdout = running?.collected.stdout?.readFrom(0) ?? EMPTY_READ
  const stderr = running?.collected.stderr?.readFrom(0) ?? EMPTY_READ
  const out = streamText(stdout)
  const err = streamText(stderr)
  let body = out
  if (err.length > 0) {
    if (body.length > 0 && !body.endsWith('\n')) body += '\n'
    body += `[stderr]\n${err}`
  }
  if (body.length === 0) body = '(no output)'

  const markers: string[] = []
  if (timedOut) markers.push(`[timed out after ${timeoutMs}ms]`)
  if (aborted) markers.push('[aborted]')
  if (outcome?.signal != null) markers.push(`[killed by signal: ${outcome.signal}]`)
  else markers.push(`[exit code: ${outcome?.exitCode ?? null}]`)
  return `${body}${body.endsWith('\n') ? '' : '\n'}${markers.join('\n')}`
}

/**
 * Execute one explicit user command on the local Host.
 * @param ctx - plugin context carrying the command's working-directory and subprocess services.
 * @param config - validated runtime and output budgets.
 * @param invocation - exact receiving Agent, raw command text, attachments, and cancellation signal.
 * @returns usage or host-selection errors, or the completed command's output and terminal status; infrastructure failures throw.
 */
export async function executeBash(
  ctx: Context,
  config: Config,
  invocation: CommandInvocation,
): Promise<CommandResult> {
  if (invocation.rawInput.trim().length === 0) {
    return { kind: 'error', text: 'Usage: /bash <command>' }
  }
  const host = ctx.workingDirectory.host(invocation.agent.session)
  if (host !== undefined) {
    return {
      kind: 'error',
      text: `Direct shell commands run only on the local Host; this Session is bound to execution host "${host.id}".`,
    }
  }

  const timer = deadline(invocation.signal, config.timeoutMs, TIMEOUT_REASON)
  let running: SubprocessHandle | undefined
  let outcome: SubprocessOutcome | undefined
  try {
    const cwd = await ctx.workingDirectory.ensure(invocation.agent, timer.signal)
    running = ctx.subprocess.spawn({
      argv: ['bash', '-c', invocation.rawInput],
      cwd,
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: config.maxOutputBytes, spill: { maxBytes: config.maxSpillBytes } },
        stderr: { maxBytes: config.maxOutputBytes, spill: { maxBytes: config.maxSpillBytes } },
      },
      graceMs: config.graceMs,
      signal: timer.signal,
    })
    outcome = await running.done
  } catch (error) {
    // A provider may reject rather than report an outcome after its managed
    // range was aborted. Preserve the captured output and cancellation facts.
    if (!timer.signal.aborted) throw error
  } finally {
    timer[Symbol.dispose]()
  }

  const timedOut = timeoutOf(timer.signal, TIMEOUT_REASON) !== undefined
  return {
    kind: 'success',
    text: renderResult(running, outcome, timedOut, timer.signal.aborted && !timedOut, config.timeoutMs),
  }
}
