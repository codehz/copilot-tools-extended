---
name: add-language-model-tool
description: "在 copilot-tools-extended 扩展中新增 VS Code Language Model Tool（Copilot Agent 工具）。Use when: 添加新工具、registerTool、languageModelTools、写 modelDescription/inputSchema、扩展 agent 工具集、仿照 delete_file 创建工具。"
argument-hint: "[工具意图，例如：重命名文件 / 读取 git blame]"
---

# 新增 Language Model Tool

为本仓库（`copilot-tools-extended`）增加一个可被 Copilot Agent 自动调用的扩展工具。

参考实现：[`src/tools/deleteFile.ts`](../../../src/tools/deleteFile.ts)。

官方文档：

- [Language Model Tool API](https://code.visualstudio.com/api/extension-guides/ai/tools)
- [contributes.languageModelTools](https://code.visualstudio.com/api/references/contribution-points#contributes.languageModelTools)

## 何时使用

- 用户要求「加一个 Copilot / agent 工具」
- 模型被迫走 shell/终端才能完成的编辑器内操作（删文件、重命名、专用查询等）
- 需要深度调用 VS Code API（`workspace.fs`、编辑器、SCM 等）

## 架构（必读）

工具分两层，**名字必须一致**：

| 层 | 位置 | 作用 |
|----|------|------|
| 静态声明 | `package.json` → `contributes.languageModelTools[]` | 元数据、`inputSchema`、是否可 `#` 引用；供 UI 与模型发现 |
| 运行时实现 | `src/tools/<tool>.ts` + `vscode.lm.registerTool(name, impl)` | 真正执行；`name` 与 package.json 的 `name` **完全一致** |

注册入口：

- [`src/tools/index.ts`](../../../src/tools/index.ts) — `registerTools()`
- [`src/extension.ts`](../../../src/extension.ts) — `activate` 里调用 `registerTools(context)`
- 激活事件：`onStartupFinished`（保证 Chat 启动前工具已注册）

```
package.json (languageModelTools)
        │ name 必须相同
        ▼
src/tools/<name>.ts  ──class implements LanguageModelTool<T>
        │
        ▼
src/tools/index.ts   ── vscode.lm.registerTool(NAME, new Tool())
        │
        ▼
src/extension.ts     ── activate → registerTools(context)
```

## 命名约定

| 字段 | 规则 | 示例（delete_file） |
|------|------|---------------------|
| 内部 `name` | `{extension-name}_{verb}_{noun}`，全局唯一 | `copilot-tools-extended_delete_file` |
| `toolReferenceName` | 用户 `#` 引用短名，`snake_case` | `delete_file` |
| `displayName` | UI 短标题 | `Delete File` |
| 常量 | `export const XXX_TOOL_NAME = '...'` | `DELETE_FILE_TOOL_NAME` |
| 源文件 | `src/tools/<camelCase>.ts` | `deleteFile.ts` |
| 参数接口 | `<Tool>Parameters` | `DeleteFileParameters` |
| 实现类 | `<Tool>Tool implements LanguageModelTool<T>` | `DeleteFileTool` |

`verb_noun` 优先（`delete_file`、`rename_file`、`get_diagnostics`），避免含糊名。

## 工作流程

### 0. 澄清工具意图

先确认（缺什么问用户，不要猜危险行为）：

1. **做什么 / 不做什么**（边界与失败时模型该怎么改）
2. **输入参数**（名称、类型、必填、默认值；路径类优先绝对路径）
3. **是否有副作用**（写盘、删改、网络、终端）→ 有则必须 confirmation
4. **返回什么**给模型（简短、可行动的文本；错误信息要对 LLM 友好）

### 1. 在 `package.json` 增加贡献点

在 `contributes.languageModelTools` 数组追加一项：

```json
{
  "name": "copilot-tools-extended_<verb>_<noun>",
  "displayName": "Human Title",
  "modelDescription": "……见下方写作要求……",
  "userDescription": "给用户看的一句话",
  "canBeReferencedInPrompt": true,
  "toolReferenceName": "<verb>_<noun>",
  "icon": "$(symbol)",
  "tags": ["filesystem"],
  "inputSchema": {
    "type": "object",
    "properties": {
      "path": {
        "type": "string",
        "description": "Absolute path preferred; workspace-relative also accepted."
      }
    },
    "required": ["path"]
  }
}
```

**`modelDescription` 必须写清（模型靠这个决定何时调用）：**

- 工具做什么、返回什么
- **何时该用 / 不该用**（例如：优先于 shell `rm`）
- 限制：工作区边界、必填参数、目录需 `recursive` 等
- 路径约定：prefer absolute paths inside workspace

**`inputSchema`：**

- 顶层必须是 `type: "object"`
- 每个 property 有清晰 `description`
- `required` 只列真正必填项
- 布尔/枚举写明语义与默认行为

可选：`when` 子句限制可用性（如仅 debug 时）。

### 2. 实现 `src/tools/<tool>.ts`

模板骨架：

```ts
import * as vscode from 'vscode';

export const FOO_TOOL_NAME = 'copilot-tools-extended_foo_bar';

export interface FooBarParameters {
  path: string;
  // ...
}

export class FooBarTool implements vscode.LanguageModelTool<FooBarParameters> {
  async prepareInvocation(
    options: vscode.LanguageModelToolInvocationPrepareOptions<FooBarParameters>,
    _token: vscode.CancellationToken
  ): Promise<vscode.PreparedToolInvocation> {
    // 有副作用 → 返回 confirmationMessages
    // 无副作用 → 可只返回 invocationMessage，或省略本方法
    return {
      invocationMessage: `Doing something with ${options.input.path}`,
      confirmationMessages: {
        title: 'Confirm action',
        message: new vscode.MarkdownString(`...\n\n`).appendCodeblock(options.input.path, 'text'),
      },
    };
  }

  async invoke(
    options: vscode.LanguageModelToolInvocationOptions<FooBarParameters>,
    token: vscode.CancellationToken
  ): Promise<vscode.LanguageModelToolResult> {
    // 1. 校验 input（schema 已校验类型，仍要检查空串/业务约束）
    // 2. 解析路径 / 权限边界
    // 3. 执行 VS Code API
    // 4. 成功 → LanguageModelToolResult([LanguageModelTextPart(...)])
    // 5. 失败 → throw new Error('对模型友好的说明 + 下一步建议')
    return new vscode.LanguageModelToolResult([
      new vscode.LanguageModelTextPart('Success: ...'),
    ]);
  }
}
```

#### 实现要点

1. **`prepareInvocation`（无副作用）**
   - 自定义进度文案 `invocationMessage`
   - 有副作用时填 `confirmationMessages`（title + message，可用 `MarkdownString` + codeblock 展示路径/命令）
   - 不保证之后一定调用 `invoke`（用户可能取消）

2. **`invoke`**
   - 输入已按 `inputSchema` 校验，仍要做业务校验
   - 成功返回 `LanguageModelToolResult`，内容尽量短、确定、可被模型继续使用
   - **失败用 `throw new Error(...)`**，消息要让模型知道：原因 + 可如何重试（换路径、加参数等）
   - 尊重 `CancellationToken`（长操作）

3. **路径类工具（强烈建议沿用 delete_file 模式）**
   - 接受：绝对路径、`file://` URI、工作区相对路径
   - multi-root：优先解析「已存在」的候选
   - **拒绝工作区外路径**（destructive 操作必做）
   - 目录 vs 文件语义要在参数或错误里说清

4. **优先 VS Code API，避免 spawn shell**
   - 文件：`vscode.workspace.fs.*`
   - 能进回收站的删除：`useTrash: true`，不支持再 fallback

### 3. 注册工具

改 [`src/tools/index.ts`](../../../src/tools/index.ts)：

```ts
import { FOO_TOOL_NAME, FooBarTool } from './fooBar';

export function registerTools(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    // ...existing tools...
    vscode.lm.registerTool(FOO_TOOL_NAME, new FooBarTool()),
  );
}
```

`registerTool` 的第一个参数 **必须** 等于 package.json 的 `name`。

### 4. 文档与变更记录

- [`README.md`](../../../README.md)：功能表加一行（工具名、参数、用途）
- [`CHANGELOG.md`](../../../CHANGELOG.md)：记一条

### 5. 校验

```bash
npm run compile
```

通过后再 `F5` 开 Extension Development Host：

1. Copilot Chat → Agent 模式
2. 工具列表能看到新工具 / 可用 `#toolReferenceName`
3. 副作用工具会弹出确认
4. 成功与失败路径各测一次（含工作区外拒绝，若适用）

## package.json 字段速查

| 字段 | 必需 | 说明 |
|------|------|------|
| `name` | ✅ | 与 `registerTool` 一致 |
| `displayName` | ✅ | UI 名称 |
| `modelDescription` | ✅ | 给模型；决定调用时机 |
| `userDescription` | 推荐 | 给用户 |
| `canBeReferencedInPrompt` | 推荐 `true` | Agent / `#` 可用 |
| `toolReferenceName` | `canBeReferencedInPrompt` 时必需 | `#` 短名 |
| `icon` | 推荐 | 如 `$(trash)`、`$(file)` |
| `inputSchema` | 有参数则必需 | JSON Schema object |
| `tags` | 可选 | 分类过滤 |
| `when` | 可选 | when 子句 |

## 设计清单（每工具过一遍）

- [ ] 名字：`copilot-tools-extended_{verb}_{noun}`，三处一致（json / 常量 / registerTool）
- [ ] `modelDescription` 含：做什么、何时用/不用、限制、路径约定
- [ ] `inputSchema` 属性均有 description；required 正确
- [ ] 有副作用 → `prepareInvocation.confirmationMessages`
- [ ] 破坏性操作 → 工作区边界检查
- [ ] 错误信息对 LLM 可行动
- [ ] 用 VS Code API，不无故走 shell
- [ ] `index.ts` 已注册；`npm run compile` 通过
- [ ] README / CHANGELOG 已更新

## 反模式

| 不要 | 原因 |
|------|------|
| package.json `name` ≠ `registerTool` 名 | 工具对模型不可见或调用失败 |
| `modelDescription` 只写「删除文件」一句话 | 模型不知何时优先于 shell、有何限制 |
| 副作用工具无 confirmation | 误删/误改风险 |
| 允许任意绝对路径删改 | 可破坏工作区外系统文件 |
| 失败只 `console.error` 不 throw | 模型收不到失败原因 |
| 用 `run_in_terminal` 实现本可用 API 的操作 | 正是本扩展要消除的模式 |
| 在 `prepareInvocation` 里执行删除/写入 | 规范要求无副作用；且可能被取消 |

## 参考：delete_file 对照

| 决策 | 做法 |
|------|------|
| 替代 shell | modelDescription 写明 use instead of rm/del |
| 参数 | `path` + 可选 `recursive` |
| 确认 | Markdown 展示路径；recursive 时额外提示 |
| 安全 | `assertInsideWorkspace`；目录必须 recursive |
| 删除 | `workspace.fs.delete` + `useTrash`，失败再永久删 |
| 返回 | `Successfully deleted file|directory: <abs path> (...)` |

新工具时复制该文件结构，替换业务逻辑即可。
