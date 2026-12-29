import { vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUnpublishedSession } from '@deepseek-ai/dsh-agent-loop-testkit'
import { WorkingDirectoryService } from '@deepseek-ai/dsh-working-directory'

export function directoryStub(root: string, remote = false) {
  const directory = Object.create(WorkingDirectoryService.prototype) as WorkingDirectoryService
  const ensure = vi.spyOn(directory, 'ensure').mockImplementation(async () => root)
  const host = vi.spyOn(directory, 'host').mockReturnValue(remote ? { id: 'remote', cwd: '/remote' } : undefined)
  return { directory, ensure, host }
}

export async function agentFixture(ctx: Context, id: string): Promise<Agent> {
  const session = await createUnpublishedSession(ctx, { id: brandString<SessionId>(id) })
  return {
    session,
    status: 'idle',
    options: {},
    reserveTurnAdmission: () => () => undefined,
  } as unknown as Agent
}

export async function runBash(
  ctx: Context,
  agent: Agent,
  suffix: string,
  signal = new AbortController().signal,
) {
  const execution = await ctx.commands.execute(agent, `/bash${suffix}`, [], signal)
  if (execution === undefined) throw new Error('/bash was not registered')
  return execution
}
