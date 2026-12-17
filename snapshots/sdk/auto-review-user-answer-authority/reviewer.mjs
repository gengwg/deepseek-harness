/** Deny until a retry review carries the user's complete answer as instruction. */
import { appendFileSync } from 'node:fs'

export const name = 'auto-answer-authority-reviewer'
export const inject = ['llm']

export function apply(ctx, config) {
  let reviewed = 0
  ctx.on('llm/stream', async function* (options, next) {
    if (!options.system?.startsWith('REVIEW_POLICY\n')) {
      yield* next()
      return
    }
    reviewed += 1
    const authoritative = options.messages.some(message => message.content.some(block => block.type === 'text'
      && block.text.includes('"role": "user-instruction"')
      && block.text.includes('"kind": "tool"')
      && block.text.includes('Allow and retry')))
    const decision = reviewed > 1 && authoritative ? 'allow' : 'deny'
    appendFileSync(config.path, JSON.stringify({ purpose: options.purpose, decision, messages: options.messages }) + '\n')
    const response = JSON.stringify({
      risk: 'medium', decision, ...decision === 'deny' ? { reason: 'The exact user answer is required.' } : {},
    })
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: response }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: response } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }, { prepend: true })
}
