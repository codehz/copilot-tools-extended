# Copilot Tools Extended

为 VS Code Copilot（Agent 模式）补充内置工具没有覆盖、或模型被迫走 shell 才能完成的操作。

## 功能

### `#delete_file` — 删除文件 / 目录

通过 VS Code `workspace.fs` 删除工作区内的文件或目录（支持时进入回收站），避免模型用 `rm` / `del` 等命令行删除。

| 参数 | 类型 | 说明 |
|------|------|------|
| `path` | string | **必填**。绝对路径、`file://` URI，或相对工作区根的路径 |
| `recursive` | boolean | 删除目录时设为 `true` |

安全策略：

- 删除前弹出确认（可 Always Allow）
- 拒绝删除当前打开工作区之外的路径
- 目录删除必须显式 `recursive: true`
- 优先 `useTrash: true`（系统支持时进回收站）

### `#overwrite_file` — 覆盖 / 创建文件

用完整新内容写入工作区文件（`workspace.fs.writeFile`），不要求匹配旧内容。适用于内置编辑工具因 `old_string` 对不上而失败、模型又容易回退到 shell 重定向（`echo` / `cat` / heredoc）的场景。

| 参数 | 类型 | 说明 |
|------|------|------|
| `path` | string | **必填**。绝对路径、`file://` URI，或相对工作区根的路径 |
| `content` | string | **必填**。完整新文件内容（UTF-8）；整文件替换，不是 diff |

安全策略：

- 写入前弹出确认（可 Always Allow）
- 拒绝工作区外路径
- 路径为目录时拒绝写入
- 文件不存在时创建；必要时自动创建父目录

## 使用

1. `F5` 启动 Extension Development Host，或安装打包后的扩展
2. 打开 Copilot Chat → Agent 模式
3. 在工具列表中启用对应工具，或在提示里写 `#delete_file` / `#overwrite_file`
4. 删除用 `#delete_file`，整文件覆盖/创建用 `#overwrite_file`，避免终端

## 开发

```bash
npm install
npm run compile
# 或持续编译
npm run watch
```

按 `F5` 启动调试宿主窗口进行验证。

## 扩展更多工具

工具实现放在 `src/tools/`：

1. 新建 `src/tools/<tool>.ts`，实现 `vscode.LanguageModelTool<T>`
2. 在 `src/tools/index.ts` 里 `registerTool`
3. 在 `package.json` → `contributes.languageModelTools` 增加声明（`name` 需与注册名一致）

命名约定：`copilot-tools-extended_{verb}_{noun}`，例如 `copilot-tools-extended_delete_file`。
