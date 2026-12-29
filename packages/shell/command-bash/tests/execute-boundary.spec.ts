import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CommandId, CommandInvocation } from '@deepseek-ai/dsh-commands'
import { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { SubprocessHandle, SubprocessOutcome, SubprocessOutputReader } from '@deepseek-ai/dsh-subprocess'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { executeBash } from '../src/execute.ts'
import { agentFixture, directoryStub } from './harness.ts'

const CONFIG = { timeoutMs: 120_000, maxOutputBytes: 64_000, maxSpillBytes: 1024, graceMs: 5 }

function reader(read: { text: string; lossy: boolean; spillPath?: string }): SubprocessOutputReader {
  return { readFrom: () => ({ ...read, nextOffset: read.text.length }) }
}

function handle(done: Promise<SubprocessOutcome>, stdout = '', lossy = false, spillPath?: string, stderr = ''): SubprocessHandle {
  const out = reader({ text: stdout, lossy, ...spillPath === undefined ? {} : { spillPath } })
  const err = reader({ text: stderr, lossy: false })
  return {
    stdin: undefined,
    stdout: undefined,
    stderr: undefined,
    control: undefined,
    collected: { stdout: out, stderr: err },
    done,
    terminate: vi.fn(),
    waitForExit: vi.fn(async () => true),
  }
}

async function invoke(
  spawn: SubprocessRuntime['spawn'],
  rawInput: string,
  signal: AbortSignal,
) {
  const ctx = new Context()
  await ctx.plugin(MemorySessionDataService)
  const subprocess = Object.create(SubprocessRuntime.prototype) as SubprocessRuntime
  const spawnMock = vi.fn(spawn)
  subprocess.spawn = spawnMock
  ctx.provide('subprocess', subprocess)
  const directory = directoryStub('/session')
  ctx.provide('workingDirectory', directory.directory)
  const agent = await agentFixture(ctx, 'command-bash-boundary')
  onTestFinished(async () => { await ctx.fiber.dispose() })
  const invocation: CommandInvocation = {
    commandId: brandString<CommandId>('boundary'), agent, rawInput, attachments: [], signal,
  }
  return { result: await executeBash(ctx, CONFIG, invocation), spawnMock }
}

describe('executeBash provider failure boundaries', () => {
  it('inserts the stderr separator when stdout has no trailing newline', async () => {
    const done = Promise.resolve({ exitCode: 0, signal: null })
    const { result } = await invoke(() => handle(done, 'partial', false, undefined, 'problem'), 'printf ignored', new AbortController().signal)
    expect(result).toEqual({ kind: 'success', text: 'partial\n[stderr]\nproblem\n[exit code: 0]' })
  })

  it('reports an unavailable spill even when the retained stream is empty', async () => {
    const done = Promise.resolve({ exitCode: 0, signal: null })
    const { result } = await invoke(() => handle(done, '', true), 'printf ignored', new AbortController().signal)
    expect(result).toEqual({
      kind: 'success',
      text: '[output truncated; full output: (unavailable)]\n[exit code: 0]',
    })
  })

  it('reports an aborted spawn before a process handle exists', async () => {
    const controller = new AbortController()
    const { result, spawnMock } = await invoke(() => {
      controller.abort()
      throw new Error('aborted before handle')
    }, 'sleep 30', controller.signal)
    expect(spawnMock).toHaveBeenCalledOnce()
    expect(result).toEqual({ kind: 'success', text: '(no output)\n[aborted]\n[exit code: null]' })
  })

  it('preserves collected output and cancellation facts when the provider rejects after abort', async () => {
    const controller = new AbortController()
    const done = new Promise<SubprocessOutcome>((_resolve, reject) => {
      controller.abort()
      reject(new Error('provider rejected after abort'))
    })
    const { result } = await invoke(() => handle(done, 'partial'), 'sleep 30', controller.signal)
    expect(result).toEqual({ kind: 'success', text: 'partial\n[aborted]\n[exit code: null]' })
  })
})
