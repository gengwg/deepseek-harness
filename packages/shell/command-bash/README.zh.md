---
description: "通过 /bash 和输入框 ! 命令直接在本地执行用户明确提交的 Bash，输出有界且不消耗模型轮次。"
kind: "package-reference"
---

# @deepseek-ai/dsh-command-bash

[English](README.md) | 中文

## 概述

`dsh-command-bash` 直接在本地 Host 上执行用户明确提交的 shell 命令。交互式输入框同时接受 `! <command>` 和 `/bash <command>`。每次调用都在会话当前工作目录中启动新的 `bash -c` 进程，捕获有界的 stdout 和 stderr，并通过普通命令生命周期记录结果，不创建模型轮次。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

随附的基础配置会挂载此插件。在交互式输入框中，短形式使用 `! <command>`，等价原生命令使用 `/bash <command>`。单独的 `!` 返回用法说明。`!hello` 这类没有空白分隔符的文本仍是普通提示词。

提交任一命令形式即授权以桌面用户身份在本地 Host 上立即执行，不再显示额外批准提示，也不发送模型请求。命令继承子进程提供方经过凭据清理后的普通用户环境：`HOME`、`PATH`、区域设置、代理设置和 `SSH_AUTH_SOCK` 保持可用，而凭据形状的环境变量名和 Harness 自有的 `DSH_*` 值不会被隐式转发。

### 输入与输出

| 输入 | 结果 |
|---|---|
| `! pwd` | 输出会话当前工作目录和 `[exit code: 0]`。 |
| `! printf 'problem' >&2; exit 7` | 作为已完成命令显示 `[stderr]` 部分和 `[exit code: 7]`。 |
| `!` 或 `/bash` | 返回 `Usage: /bash <command>`，不启动进程。 |
| `!hello` | 作为普通文本发送给模型；缺少命令分隔符不会认领该行。 |
| 绑定远程执行主机的会话中的 `! <command>` | 在启动进程前拒绝，并指出非本地主机。 |

输出先显示 stdout；如有 stderr，再显示带标记的部分。超过配置内存上限的输出保留尾部，并在可用时附上完整输出 spill 文件路径。超时、调用方取消、终止信号和数字退出码分别显示，因此命令即使捕获信号，也不会掩盖执行曾被中断。

### 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `timeoutMs` | `120000` | 包含目录准备在内的最长命令运行时间。 |
| `maxOutputBytes` | `64000` | 每个输出流的内存上限；超出后保留尾部。 |
| `maxSpillBytes` | `67108864` | 每个输出流的完整 spill 文件上限。 |
| `graceMs` | `3000` | 托管终止和继承管道的宽限期。 |

### 自定义组合

挂载命令注册表、子进程提供方、工作目录服务和此插件：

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

Web 命令管线提供 `!` 适配器，其他命令适配器可直接调用 `/bash`。此包有意不使用 `ctx.shell`：该服务是 agent 选定且可能沙箱化的执行器，而这里的命令是用户直接操作。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节——点击展开</summary>

每个获准调用在处理前记录 `command/run`，结算后记录 `command/done`。这些仅日志事件不会进入模型历史。非零退出和超时作为成功命令结果返回输出；调用方取消和基础设施失败会拒绝命令执行，并由注册表记录为错误。

处理器在解析目录前读取所选执行主机。本地调用通过 `ctx.workingDirectory.ensure()` 解析会话当前目录，再通过 `ctx.subprocess` 启动 Bash，stdin 被忽略，输出流有界收集。子进程提供方负责凭据清理、输出 spill 文件、托管进程范围终止和静默退出。合并后的截止时间覆盖目录准备和执行。插件生命周期会在拆解完成前中止并排空活动调用。

### 源码位置

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 验证预算、注册 `/bash`、管理活动操作生命周期 |
| [`src/execute.ts`](src/execute.ts) | 本地校验、子进程执行、输出和状态渲染 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [命令包](../../interaction/commands/README.zh.md)——无模型命令注册、生命周期和取消。
- [子进程包](../../subprocess/subprocess/README.zh.md)——托管进程范围、收集输出和凭据清理。
- [工作目录包](../../session/working-directory/README.zh.md)——会话目录解析和执行主机选择。
- [Web 命令管线](../../client/ui-commands/README.zh.md)——斜杠和 `!` 输入裁决。

-----

<a id="model-experience"></a>
## 模型体验

命令输入、进程输出和生命周期均不进入模型历史，因此没有模型可见内容。

#### KV 缓存影响

直接执行不组装模型请求，也不影响提供方缓存内容。之后的提示词独立于命令输入和输出，除非用户另行包含它们。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **仅前台执行**——输出在结算后显示；不提供交互式 stdin、流式输出、后台作业或持久 shell 状态。
- **仅本地 Host**——绑定远程执行主机的会话会被拒绝，不会静默地在错误机器上运行。
- **全新 Bash 进程**——`cd`、变量、别名和 shell 选项不会在调用之间保留。
- **仅 POSIX**——此包启动 `bash -c`，不提供 PowerShell 对应实现。

<a id="dev-note"></a>
### 开发备注

无。
