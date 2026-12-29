// Real-browser coverage for direct `! <command>` execution through the shipped
// Web composition and Host subprocess provider. A non-zero shell exit renders
// its output without opening another model turn.
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import {
  assertFixtureInventory, captureStableAria, compareOrRefreshGolden,
  launchWebScaffold, recordFixture, watchConsole, webSnapshotMode, type WebScaffold,
} from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage, saveFailureShot } from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('../../../snapshots/web/bang-command', import.meta.url))
const FIXTURE = join(SNAPSHOT_DIR, 'session.v3.jsonl')
const EXPECTED_DIR = fileURLToPath(new URL('./expected/bang-command', import.meta.url))
const OUTPUT_EXPECTED = join(EXPECTED_DIR, 'output.expected.md')
const MODE = webSnapshotMode()
const PROMPT = 'Reply with the single word LIGHTHOUSE and stop.'
const COMMAND = 'printf \'%s\\n\' "$PWD"; printf \'BANG_COMMAND_ERR\\n\' >&2; exit 7'

describe('web e2e: ! command Host execution', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>

  beforeAll(async () => {
    scaffold = await launchWebScaffold({
      compareReplaySession: true,
      ...(MODE === 'record' ? {} : { replayFixture: FIXTURE, paceMs: 5 }),
    })
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  it('runs Bash locally and renders output without another model turn', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-bang-command'))
    const input = page.locator('[data-composer-input]').first()
    await input.waitFor({ timeout: 10_000 })
    const settled = scaffold.whenTurnSettled()
    await input.fill(PROMPT)
    await input.press('Enter')
    const sessionId = await settled
    const agent = scaffold.ctx.agents.get(sessionId)
    if (agent === undefined) throw new Error(`missing agent for ${sessionId}`)
    const before = agent.session.snapshotEvents()

    await input.fill(`! ${COMMAND}`)
    await input.press('Enter')
    const transcript = page.locator('[class*="centerCol"]').first()
    await expect.poll(() => transcript.innerText(), { timeout: 10_000 }).toContain('[exit code: 7]')
    await expect.poll(() => input.textContent(), { timeout: 10_000 }).toBe('')
    const rendered = await transcript.innerText()
    expect(rendered).toContain(scaffold.workspaceCwd)
    expect(rendered).toContain('[stderr]')
    expect(rendered).toContain('BANG_COMMAND_ERR')

    const after = agent.session.snapshotEvents()
    const count = (events: typeof before, type: string) => events.filter(event => event.type === type).length
    expect(count(after, 'turn/start')).toBe(count(before, 'turn/start'))
    expect(count(after, 'user/message')).toBe(count(before, 'user/message'))
    expect(count(after, 'command/run')).toBe(count(before, 'command/run') + 1)
    expect(count(after, 'command/done')).toBe(count(before, 'command/done') + 1)
    expect(after.filter(event => event.type === 'command/run').at(-1)).toMatchObject({
      data: { name: 'bash', args: ` ${COMMAND}`, source: { kind: 'user' } },
    })
    const done = after.filter(event => event.type === 'command/done').at(-1)
    expect(done).toMatchObject({ data: { kind: 'success' } })
    if (done?.type !== 'command/done') throw new Error('missing command completion')
    expect(done.data.text).toContain(scaffold.workspaceCwd)
    expect(done.data.text).toContain('[stderr]\nBANG_COMMAND_ERR\n')
    expect(done.data.text).toContain('[exit code: 7]')
    if (MODE === 'record') await recordFixture(scaffold, sessionId, FIXTURE)

    const snapshot = await captureStableAria(page, '[class*="centerCol"]', scaffold.workspaceCwd)
    await compareOrRefreshGolden(OUTPUT_EXPECTED, snapshot, MODE)
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 60_000)

  it('keeps the expected-file inventory closed', async () => {
    await assertFixtureInventory(EXPECTED_DIR, ['output.expected.md'])
    await assertFixtureInventory(SNAPSHOT_DIR, ['session.v3.jsonl', 'session.v4.jsonl'])
  })
})
