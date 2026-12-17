/** Record and deny every Auto review; main-model requests continue to replay. */
import { appendFileSync } from 'node:fs'

export const name = 'auto-review-interaction-reviewer'
export const inject = ['llm']

export function apply(ctx, config) {
  ctx.on('llm/stream', async function* (options, next) {
    if (!options.system?.startsWith('REVIEW_POLICY\n')) {
      yield* next()
      return
    }
    appendFileSync(config.path, JSON.stringify({ purpose: options.purpose }) + '\n')
    const response = '{"risk":"medium","decision":"deny","reason":"Any reviewed call is denied by this fixture."}'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: response }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: response } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }, { prepend: true })
}
