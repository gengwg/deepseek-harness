import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { LocalSubprocessRuntime } from '@deepseek-ai/dsh-subprocess-local'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as commandBash from '@deepseek-ai/dsh-command-bash'
import { agentFixture, directoryStub, runBash } from './harness.ts'

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  if (context !== undefined) await context.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

describe('command-bash real Loader composition', () => {
  it('discovers /bash and records its real result without model history', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-command-bash-loader-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, [
      "- name: '@deepseek-ai/dsh-commands'",
      "- name: '@deepseek-ai/dsh-subprocess-local'",
      "- name: '@deepseek-ai/dsh-command-bash'",
      '',
    ].join('\n'))

    context = new Context()
    context.baseUrl = pathToFileURL(root).href + '/'
    await context.plugin(MemorySessionDataService)
    await context.plugin(Loader)
    const directory = directoryStub(root)
    context.provide('workingDirectory', directory.directory)
    context.loader.builtins.include = Include
    const modules = new Map<string, unknown>([
      ['@deepseek-ai/dsh-commands', CommandRuntime],
      ['@deepseek-ai/dsh-subprocess-local', LocalSubprocessRuntime],
      ['@deepseek-ai/dsh-command-bash', commandBash],
    ])
    context.loader.internal = {
      version: 'v2',
      async import(specifier: string) {
        if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
        return modules.get(specifier)
      },
    } as unknown as NonNullable<typeof context.loader.internal>
    await context.loader.create({
      name: 'cordis:include',
      config: { path: pathToFileURL(configPath).href },
    })
    await context.loader.await()

    const agent = await agentFixture(context, 'loader-command-bash')
    expect(context.commands.list(agent)).toContainEqual({
      definitionId: '@deepseek-ai/dsh-command-bash',
      name: 'bash',
      description: 'Run a shell command on this computer',
      input: { hint: '<command>' },
    })
    const execution = await runBash(context, agent, ' printf loader-ok')
    expect(execution.result.kind).toBe('success')
    expect(execution.result.text).toContain('loader-ok')
    expect(execution.result.text).toContain('[exit code: 0]')
    expect(agent.session.snapshotEvents().map(event => event.type)).toEqual(['command/run', 'command/done'])
    expect(agent.session.surface.nodes).toEqual([])
    expect(agent.session.deriveMessages()).toEqual([])
  })
})
