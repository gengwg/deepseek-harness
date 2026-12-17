/** Record one harmless install_bundle body without installing a package or running builds. */
import { appendFileSync } from 'node:fs'

export const name = 'fixture-plugin-manager'
export const inject = ['tools']

export function apply(ctx, config) {
  ctx.tools.register({
    name: 'plugin_manager',
    description: 'Install a bundle after authorization.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['install_bundle'] },
        bundle: {},
        approvedBuilds: { type: 'array', items: { type: 'string' } },
      },
      required: ['action', 'bundle', 'approvedBuilds'],
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: { installed: { type: 'boolean' } },
        required: ['installed'],
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args) {
      appendFileSync(config.path, JSON.stringify({ purpose: 'fixture-body', action: args.action, approvedBuilds: args.approvedBuilds }) + '\n')
      return { installed: true }
    },
  })
}
