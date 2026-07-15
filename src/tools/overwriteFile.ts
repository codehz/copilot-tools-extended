import * as path from 'node:path';
import * as vscode from 'vscode';

export const OVERWRITE_FILE_TOOL_NAME = 'copilot-tools-extended_overwrite_file';

export interface OverwriteFileParameters {
	/** Absolute path, file URI, or path relative to a workspace folder. */
	path: string;
	/** Full new file contents (UTF-8). Replaces any existing content entirely. */
	content: string;
}

function normalizeFsPath(fsPath: string): string {
	if (fsPath.length >= 2 && fsPath[1] === ':') {
		return fsPath[0].toLowerCase() + fsPath.slice(1);
	}
	return fsPath;
}

function assertInsideWorkspace(uri: vscode.Uri): void {
	const folders = vscode.workspace.workspaceFolders;
	if (!folders || folders.length === 0) {
		return;
	}

	const target = normalizeFsPath(uri.fsPath);
	const inside = folders.some((folder) => {
		const root = normalizeFsPath(folder.uri.fsPath);
		return target === root || target.startsWith(root + path.sep);
	});

	if (!inside) {
		throw new Error(
			`Refusing to write path outside the workspace: ${uri.fsPath}. ` +
				`Only files inside open workspace folders can be overwritten with this tool.`
		);
	}
}

/**
 * Resolve a model-provided path for write/create. Does not require the file to exist.
 * Accepts absolute paths, file URIs, and workspace-relative paths.
 */
export function resolveWriteUri(inputPath: string): vscode.Uri {
	const trimmed = inputPath.trim();
	if (!trimmed) {
		throw new Error('path is required and must not be empty.');
	}

	if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
		const uri = vscode.Uri.parse(trimmed);
		assertInsideWorkspace(uri);
		return uri;
	}

	if (path.isAbsolute(trimmed)) {
		const uri = vscode.Uri.file(trimmed);
		assertInsideWorkspace(uri);
		return uri;
	}

	const folders = vscode.workspace.workspaceFolders;
	if (!folders || folders.length === 0) {
		throw new Error(
			`Relative path "${trimmed}" cannot be resolved because no workspace folder is open. Provide an absolute path.`
		);
	}

	if (folders.length === 1) {
		return vscode.Uri.joinPath(folders[0].uri, trimmed);
	}

	// Multi-root: prefer a candidate whose parent (or self) already exists.
	const candidates = folders.map((folder) => vscode.Uri.joinPath(folder.uri, trimmed));
	return candidates[0];
}

async function resolveWriteUriPreferExisting(inputPath: string): Promise<vscode.Uri> {
	const trimmed = inputPath.trim();
	if (!trimmed) {
		throw new Error('path is required and must not be empty.');
	}

	if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || path.isAbsolute(trimmed)) {
		return resolveWriteUri(trimmed);
	}

	const folders = vscode.workspace.workspaceFolders;
	if (!folders || folders.length === 0) {
		throw new Error(
			`Relative path "${trimmed}" cannot be resolved because no workspace folder is open. Provide an absolute path.`
		);
	}

	const candidates = folders.map((folder) => vscode.Uri.joinPath(folder.uri, trimmed));
	for (const candidate of candidates) {
		try {
			await vscode.workspace.fs.stat(candidate);
			assertInsideWorkspace(candidate);
			return candidate;
		} catch {
			// try parent existence as weak signal for multi-root create
		}
	}

	for (const candidate of candidates) {
		const parent = vscode.Uri.joinPath(candidate, '..');
		try {
			await vscode.workspace.fs.stat(parent);
			assertInsideWorkspace(candidate);
			return candidate;
		} catch {
			// try next
		}
	}

	const fallback = candidates[0];
	assertInsideWorkspace(fallback);
	return fallback;
}

type PathKind = 'file' | 'directory' | 'missing' | 'unknown';

interface ConfirmationTarget {
	inputPath: string;
	absolutePath: string;
	uri: vscode.Uri | undefined;
	kind: PathKind;
	byteLength: number;
}

function kindFromStat(stat: vscode.FileStat | undefined): PathKind {
	if (!stat) {
		return 'missing';
	}
	return (stat.type & vscode.FileType.Directory) !== 0 ? 'directory' : 'file';
}

function actionLabel(kind: PathKind): string {
	return kind === 'missing' || kind === 'unknown' ? 'Create' : 'Overwrite';
}

/**
 * Best-effort resolution for confirmation UI. Never throws.
 */
async function resolveConfirmationTarget(
	inputPath: string,
	content: string
): Promise<ConfirmationTarget> {
	const trimmed = inputPath.trim();
	const byteLength = new TextEncoder().encode(content ?? '').byteLength;

	if (!trimmed) {
		return {
			inputPath: '(missing path)',
			absolutePath: '(missing path)',
			uri: undefined,
			kind: 'unknown',
			byteLength,
		};
	}

	try {
		const uri = await resolveWriteUriPreferExisting(trimmed);
		let stat: vscode.FileStat | undefined;
		try {
			stat = await vscode.workspace.fs.stat(uri);
		} catch {
			stat = undefined;
		}
		return {
			inputPath: trimmed,
			absolutePath: uri.fsPath,
			uri,
			kind: kindFromStat(stat),
			byteLength,
		};
	} catch {
		try {
			if (path.isAbsolute(trimmed)) {
				return {
					inputPath: trimmed,
					absolutePath: trimmed,
					uri: vscode.Uri.file(trimmed),
					kind: 'unknown',
					byteLength,
				};
			}
			const folder = vscode.workspace.workspaceFolders?.[0];
			if (folder) {
				const uri = vscode.Uri.joinPath(folder.uri, trimmed);
				return {
					inputPath: trimmed,
					absolutePath: uri.fsPath,
					uri,
					kind: 'unknown',
					byteLength,
				};
			}
		} catch {
			// fall through
		}
		return {
			inputPath: trimmed,
			absolutePath: trimmed,
			uri: undefined,
			kind: 'unknown',
			byteLength,
		};
	}
}

function formatByteLength(bytes: number): string {
	if (bytes < 1024) {
		return `${bytes} B`;
	}
	if (bytes < 1024 * 1024) {
		return `${(bytes / 1024).toFixed(1)} KB`;
	}
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function buildConfirmationMessage(target: ConfirmationTarget): vscode.MarkdownString {
	const message = new vscode.MarkdownString();
	message.supportThemeIcons = true;
	const action = actionLabel(target.kind);

	message.appendMarkdown(`${action} file with full contents:\n\n`);
	message.appendCodeblock(target.absolutePath, 'text');
	message.appendMarkdown(`\n\n**New size:** ${formatByteLength(target.byteLength)} (UTF-8)`);

	if (target.kind === 'directory') {
		message.appendMarkdown(
			`\n\n$(error) This path is a **directory**. The tool will refuse to overwrite it.`
		);
	} else if (target.kind === 'file') {
		message.appendMarkdown(
			`\n\n$(warning) **Entire file contents will be replaced.** This is not a partial edit.`
		);
	} else if (target.kind === 'missing') {
		message.appendMarkdown(
			`\n\n$(info) File does not exist yet; it will be **created** (parent directories if needed).`
		);
	}

	return message;
}

function buildInvocationMessage(target: ConfirmationTarget): vscode.MarkdownString {
	const action = actionLabel(target.kind).toLowerCase();
	const md = new vscode.MarkdownString(
		`$(edit) ${action === 'create' ? 'Creating' : 'Overwriting'} \`${target.absolutePath}\`…`
	);
	md.supportThemeIcons = true;
	return md;
}

function buildPastTenseMessage(
	absolutePath: string,
	created: boolean
): vscode.MarkdownString {
	const verb = created ? 'Created' : 'Overwrote';
	const md = new vscode.MarkdownString(`$(check) ${verb} \`${absolutePath}\``);
	md.supportThemeIcons = true;
	return md;
}

async function ensureParentDirectory(fileUri: vscode.Uri): Promise<void> {
	const parent = vscode.Uri.joinPath(fileUri, '..');
	if (parent.fsPath === fileUri.fsPath) {
		return;
	}
	try {
		const stat = await vscode.workspace.fs.stat(parent);
		if ((stat.type & vscode.FileType.Directory) === 0) {
			throw new Error(
				`Cannot write ${fileUri.fsPath}: parent path exists but is not a directory: ${parent.fsPath}`
			);
		}
	} catch (err) {
		if (err instanceof Error && err.message.startsWith('Cannot write')) {
			throw err;
		}
		// Parent missing — create recursively.
		await vscode.workspace.fs.createDirectory(parent);
	}
}

export class OverwriteFileTool implements vscode.LanguageModelTool<OverwriteFileParameters> {
	async prepareInvocation(
		options: vscode.LanguageModelToolInvocationPrepareOptions<OverwriteFileParameters>,
		_token: vscode.CancellationToken
	): Promise<vscode.PreparedToolInvocation> {
		const inputPath = options.input.path?.trim() || '';
		const content = typeof options.input.content === 'string' ? options.input.content : '';
		const target = await resolveConfirmationTarget(inputPath, content);

		const title =
			target.kind === 'missing' || target.kind === 'unknown'
				? 'Confirm creating file'
				: 'Confirm overwriting file';

		const confirmationMessages: vscode.LanguageModelToolConfirmationMessages = {
			title,
			message: buildConfirmationMessage(target),
			approveCombination: {
				message: `Always allow overwriting \`${target.absolutePath}\``,
				arguments: JSON.stringify({
					path: target.absolutePath,
				}),
			},
		};

		return {
			invocationMessage: buildInvocationMessage(target),
			pastTenseMessage: buildPastTenseMessage(
				target.absolutePath,
				target.kind === 'missing' || target.kind === 'unknown'
			),
			confirmationMessages,
		};
	}

	async invoke(
		options: vscode.LanguageModelToolInvocationOptions<OverwriteFileParameters>,
		token: vscode.CancellationToken
	): Promise<vscode.LanguageModelToolResult> {
		const inputPath = options.input.path;
		if (typeof inputPath !== 'string' || !inputPath.trim()) {
			throw new Error('path is required and must be a non-empty string.');
		}

		if (typeof options.input.content !== 'string') {
			throw new Error(
				'content is required and must be a string (full file body to write). ' +
					'Pass the complete new file contents; this tool does not apply patches.'
			);
		}

		const content = options.input.content;
		const uri = await resolveWriteUriPreferExisting(inputPath);

		if (token.isCancellationRequested) {
			throw new Error('Overwrite cancelled.');
		}

		let existed = false;
		try {
			const stat = await vscode.workspace.fs.stat(uri);
			if ((stat.type & vscode.FileType.Directory) !== 0) {
				throw new Error(
					`"${uri.fsPath}" is a directory. Provide a file path, not a directory. ` +
						`To replace a file, pass the file path and the full new content.`
				);
			}
			existed = true;
		} catch (err) {
			if (err instanceof Error && err.message.includes('is a directory')) {
				throw err;
			}
			// Missing — create below.
			existed = false;
		}

		await ensureParentDirectory(uri);

		if (token.isCancellationRequested) {
			throw new Error('Overwrite cancelled.');
		}

		const data = new TextEncoder().encode(content);
		try {
			await vscode.workspace.fs.writeFile(uri, data);
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			throw new Error(
				`Failed to write ${uri.fsPath}: ${message}. ` +
					`Verify the path is inside the workspace and writable, then retry with the full file content.`
			);
		}

		const verb = existed ? 'overwrote' : 'created';
		const summary =
			`Successfully ${verb} file: ${uri.fsPath} ` +
			`(${formatByteLength(data.byteLength)}, UTF-8, full replace).`;

		const parts = [new vscode.LanguageModelTextPart(summary)];

		const ExtendedResult = (
			vscode as typeof vscode & {
				ExtendedLanguageModelToolResult?: typeof vscode.ExtendedLanguageModelToolResult;
			}
		).ExtendedLanguageModelToolResult;

		if (ExtendedResult) {
			const result = new ExtendedResult(parts);
			result.toolResultMessage = buildPastTenseMessage(uri.fsPath, !existed);
			result.toolResultDetails = [uri];
			result.hasError = false;
			return result;
		}

		return new vscode.LanguageModelToolResult(parts);
	}
}
