---
description: "Direct user-invoked local Bash execution through /bash and composer ! commands, with bounded output and no model turn."
kind: "package-reference"
---

# @deepseek-ai/dsh-command-bash

English | [中文](README.zh.md)

## Summary

`dsh-command-bash` runs an explicit user's shell command directly on the local Host. Interactive composers accept both `! <command>` and `/bash <command>`. Each invocation starts a fresh `bash -c` process in the Session's current working directory, captures bounded stdout and stderr, and records the result through the ordinary command lifecycle without creating a model turn.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The shipped base mounts this plugin. In an interactive composer, type `! <command>` for the short form or `/bash <command>` for the equivalent native command. A bare `!` returns usage. Text such as `!hello` without whitespace remains an ordinary prompt.

Submitting either command form authorizes immediate execution as the desktop user on the local Host. There is no additional approval prompt and no model request. The command inherits the subprocess provider's ordinary user environment after its credential scrub: `HOME`, `PATH`, locale, proxy settings, and `SSH_AUTH_SOCK` remain available, while credential-shaped environment names and Harness-owned `DSH_*` values are not forwarded implicitly.

### Input and output

| Input | Result |
|---|---|
| `! pwd` | Print the Session's current working directory and `[exit code: 0]`. |
| `! printf 'problem' >&2; exit 7` | Render a `[stderr]` section and `[exit code: 7]` as a completed command. |
| `!` or `/bash` | Return `Usage: /bash <command>` without starting a process. |
| `!hello` | Send ordinary text to the model; the missing command separator does not claim the line. |
| `! <command>` on a remote execution-host Session | Refuse before spawning and name the non-local host. |

Stdout appears first, followed by a marked stderr section when present. Output beyond the configured in-memory cap is truncated to its tail and accompanied by the complete-stream spill path when available. Timeout, caller cancellation, terminating signal, and numeric exit code appear independently, so a command that traps a signal cannot conceal that it was interrupted.

### Configuration

| Field | Default | Meaning |
|---|---|---|
| `timeoutMs` | `120000` | Maximum command runtime, including directory preparation. |
| `maxOutputBytes` | `64000` | Per-stream in-memory cap; overflow retains the tail. |
| `maxSpillBytes` | `67108864` | Per-stream complete-output spill cap. |
| `graceMs` | `3000` | Managed-termination and inherited-pipe grace period. |

### Custom composition

Mount the command registry, a subprocess provider, the working-directory service, and this plugin:

```yaml
- id: commands
  name: '@deepseek-ai/dsh-commands'
- id: subprocess-local
  name: '@deepseek-ai/dsh-subprocess-local'
- id: working-directory
  name: '@deepseek-ai/dsh-working-directory'
- id: command-bash
  name: '@deepseek-ai/dsh-command-bash'
```

The Web command pipeline supplies the `!` adapter. Other command adapters may invoke `/bash` directly. This package deliberately does not use `ctx.shell`: that service is the agent's selected, possibly sandboxed executor, while this command is a direct user action.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Every admitted invocation records `command/run` before the handler starts and `command/done` after settlement. These log-only events do not enter model history. Non-zero exits and timeouts return output as a successful command result; caller cancellation and infrastructure failures reject the command execution and are logged as errors by the registry.

The handler reads the selected execution host before resolving the directory. A local invocation resolves the current Session directory through `ctx.workingDirectory.ensure()`, then starts Bash through `ctx.subprocess` with ignored stdin and bounded collected streams. The subprocess provider owns credential scrubbing, output spill files, managed-range termination, and quiescence. A fused deadline includes directory preparation and execution. The plugin lifecycle aborts and drains active invocations before teardown completes.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Validated budgets, `/bash` registration, active-operation lifecycle |
| [`src/execute.ts`](src/execute.ts) | Local-only validation, subprocess execution, output and status rendering |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Commands package](../../interaction/commands/README.md) — no-model command registration, lifecycle, and cancellation.
- [Subprocess package](../../subprocess/subprocess/README.md) — managed process ranges, collected output, and environment scrubbing.
- [Working-directory package](../../session/working-directory/README.md) — Session directory resolution and execution-host selection.
- [Web command pipeline](../../client/ui-commands/README.md) — slash and `!` composer adjudication.

-----

<a id="model-experience"></a>
## Model Experience

None, as the command input, process output, and lifecycle stay out of model history.

#### KV Cache effect

Direct execution does not assemble a model request and does not affect provider cache contents. Any later prompt is independent of the command's input and output unless the user separately includes them.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Foreground only** — output appears after settlement; interactive stdin, streaming output, background jobs, and persistent shell state are not provided.
- **Local Host only** — a Session bound to a remote execution host is refused rather than silently running on the wrong machine.
- **Fresh Bash process** — `cd`, variables, aliases, and shell options do not persist between invocations.
- **POSIX only** — this package starts `bash -c`; it does not provide a PowerShell counterpart.

<a id="dev-note"></a>
### Dev Note

None.
