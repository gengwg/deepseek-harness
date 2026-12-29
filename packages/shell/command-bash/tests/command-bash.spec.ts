import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import CommandRuntime, { type CommandResult } from '@deepseek-ai/dsh-commands'
import { LocalSubprocessRuntime } from '@deepseek-ai/dsh-subprocess-local'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as commandBash from '@deepseek-ai/dsh-command-bash'
import type { Config } from '@deepseek-ai/dsh-command-bash'
import { agentFixture, directoryStub, runBash } from './harness.ts'

async function harness(config: Partial<Config> = {}, remote = false) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-command-bash-'))
  const ctx = new Context()
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(CommandRuntime)
  await ctx.plugin(LocalSubprocessRuntime)
  const directory = directoryStub(root, remote)
  ctx.provide('workingDirectory', directory.directory)
  const plugin = await ctx.plugin(commandBash, {
    timeoutMs: 120_000,
    maxOutputBytes: 64_000,
    maxSpillBytes: 64 * 1024 * 1024,
    graceMs: 3_000,
    ...config,
  })
  const agent = await agentFixture(ctx, 'command-bash-test')
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  return { ctx, root, agent, plugin, directory }
}

function expectLastLifecycle(
  test: Awaited<ReturnType<typeof harness>>,
  args: string,
  outcome: CommandResult,
): void {
  const lifecycle = test.agent.session.snapshotEvents()
    .filter(event => event.type === 'command/run' || event.type === 'command/done')
    .slice(-2)
  expect(lifecycle.map(event => ({ type: event.type, data: event.data }))).toEqual([
    {
      type: 'command/run',
      data: {
        commandId: lifecycle[0]?.type === 'command/run' ? lifecycle[0].data.commandId : undefined,
        name: 'bash',
        args,
        source: { kind: 'user' },
      },
    },
    {
      type: 'command/done',
      data: {
        commandId: lifecycle[0]?.type === 'command/run' ? lifecycle[0].data.commandId : undefined,
        ...outcome,
      },
    },
  ])
  expect(test.agent.session.surface.nodes).toEqual([])
  expect(test.agent.session.deriveMessages()).toEqual([])
}

describe('@deepseek-ai/dsh-command-bash registration', () => {
  it('registers /bash with Loader-safe exports and disposes it', async () => {
    const test = await harness()
    expect(commandBash.name).toBe('command-bash')
    expect(commandBash.inject).toEqual(['commands', 'subprocess', 'workingDirectory'])
    expect('default' in commandBash).toBe(false)
    const loader = Object.create(Loader.prototype) as Loader
    expect(loader.unwrapExports(commandBash)).toBe(commandBash)
    expect(test.ctx.commands.list(test.agent)).toContainEqual({
      definitionId: '@deepseek-ai/dsh-command-bash',
      name: 'bash',
      description: 'Run a shell command on this computer',
      input: { hint: '<command>' },
    })
    await test.plugin.dispose()
    expect(test.ctx.commands.find(test.agent, 'bash')).toBeUndefined()
  })
})

describe('/bash real Host execution', () => {
  it('runs the raw command in the Session cwd and returns stdout, stderr, and a non-zero exit', async () => {
    const test = await harness()
    const args = ' printf \'%s\\n\' "$PWD"; printf \'problem\\n\' >&2; exit 7'
    const execution = await runBash(test.ctx, test.agent, args)
    expect(execution.result.kind).toBe('success')
    expect(execution.result.text).toContain(`${test.root}\n`)
    expect(execution.result.text).toContain('[stderr]\nproblem\n')
    expect(execution.result.text).toContain('[exit code: 7]')
    expectLastLifecycle(test, args, execution.result)
  })

  it('retains ordinary environment entries and scrubs credential-shaped and DSH entries', async () => {
    vi.stubEnv('COMMAND_BASH_TEST_VISIBLE', 'visible')
    vi.stubEnv('COMMAND_BASH_TEST_TOKEN', 'must-not-leak')
    vi.stubEnv('DSH_COMMAND_BASH_TEST', 'must-not-leak')
    onTestFinished(() => { vi.unstubAllEnvs() })
    const test = await harness()
    const execution = await runBash(test.ctx, test.agent,
      ' printf \'%s|%s|%s\' "${COMMAND_BASH_TEST_VISIBLE:-}" "${COMMAND_BASH_TEST_TOKEN:-}" "${DSH_COMMAND_BASH_TEST:-}"')
    expect(execution.result.text).toContain('visible||')
    expect(execution.result.text).not.toContain('must-not-leak')
  })

  it('returns usage for blank input before resolving a directory or spawning', async () => {
    const test = await harness()
    const execution = await runBash(test.ctx, test.agent, '   ')
    expect(execution.result).toEqual({ kind: 'error', text: 'Usage: /bash <command>' })
    expect(test.directory.ensure).not.toHaveBeenCalled()
  })

  it('refuses a non-local execution host before resolving a directory or spawning', async () => {
    const test = await harness({}, true)
    const execution = await runBash(test.ctx, test.agent, ' pwd')
    expect(execution.result.kind).toBe('error')
    expect(execution.result.text).toMatch(/local Host.*"remote"/)
    expect(test.directory.ensure).not.toHaveBeenCalled()
  })

  it('shows a successful exit when the command produced no output', async () => {
    const test = await harness()
    const execution = await runBash(test.ctx, test.agent, ' true')
    expect(execution.result).toEqual({ kind: 'success', text: '(no output)\n[exit code: 0]' })
  })

  it('bounds retained output and preserves the complete stream in its spill file', async () => {
    const test = await harness({ maxOutputBytes: 16, maxSpillBytes: 1024 })
    const execution = await runBash(test.ctx, test.agent, " printf '%0100d' 0")
    expect(execution.result.text).toContain('[output truncated; full output: ')
    expect(execution.result.text).toContain('[exit code: 0]')
    const spillPath = /full output: ([^\]]+)/.exec(execution.result.text ?? '')?.[1]
    expect(spillPath).toBeDefined()
    expect(await readFile(spillPath!, 'utf8')).toBe('0'.repeat(100))
  })

  it('reports and terminates a command that reaches its timeout', async () => {
    const test = await harness({ timeoutMs: 20, graceMs: 5 })
    const execution = await runBash(test.ctx, test.agent, ' sleep 5')
    expect(execution.result.text).toContain('[timed out after 20ms]')
    expect(execution.result.text).toMatch(/\[killed by signal: SIG/)
  }, 2_000)

  it('rejects caller cancellation and terminates the process before disposal completes', async () => {
    const test = await harness({ graceMs: 5 })
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort() }, 20)
    try {
      const pending = runBash(test.ctx, test.agent, ' sleep 5', controller.signal)
      await expect(pending).rejects.toThrow('This operation was aborted')
      await test.plugin.dispose()
      const done = test.agent.session.snapshotEvents().at(-1)
      expect(done).toMatchObject({ type: 'command/done', data: { kind: 'error', text: 'This operation was aborted' } })
    } finally {
      clearTimeout(timer)
    }
  }, 2_000)

  it('rejects a real spawn failure and records it as an infrastructure error', async () => {
    const test = await harness()
    test.directory.ensure.mockResolvedValue(join(test.root, 'missing'))
    await expect(runBash(test.ctx, test.agent, ' true')).rejects.toThrow('spawn bash ENOENT')
    const done = test.agent.session.snapshotEvents().at(-1)
    expect(done).toMatchObject({ type: 'command/done', data: { kind: 'error', text: 'spawn bash ENOENT' } })
  })

  it('aborts active execution and unregisters during plugin disposal', async () => {
    const test = await harness({ graceMs: 5 })
    const pending = runBash(test.ctx, test.agent, ' sleep 30')
    await new Promise(resolve => setTimeout(resolve, 20))
    await test.plugin.dispose()
    const execution = await pending
    expect(execution.result.text).toContain('[aborted]')
    expect(test.ctx.commands.find(test.agent, 'bash')).toBeUndefined()
  }, 2_000)
})
