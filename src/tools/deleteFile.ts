import * as path from 'node:path';
import * as vscode from 'vscode';

export const DELETE_FILE_TOOL_NAME = 'copilot-tools-extended_delete_file';

export interface DeleteFileParameters {
	/** Absolute path, or path relative to a workspace folder. */
	path: string;
	/** When true, delete directories and their contents. Required for non-empty directories. */
	recursive?: boolean;
}

/**
 * Resolve a model-provided path to a workspace URI.
 * Accepts absolute paths and workspace-relative paths.
 */
export function resolveWorkspaceUri(inputPath: string): vscode.Uri {
	const trimmed = inputPath.trim();
	if (!trimmed) {
		throw new Error('path is required and must not be empty.');
	}

	// file:// or other schemes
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

	// Prefer an exact match under a single folder; if multi-root, try each.
	const candidates = folders.map((folder) => vscode.Uri.joinPath(folder.uri, trimmed));
	if (candidates.length === 1) {
		return candidates[0];
	}

	// Multi-root: return first existing candidate, else first folder join.
	// Existence is checked later in invoke.
	return candidates[0];
}

function assertInsideWorkspace(uri: vscode.Uri): void {
	const folders = vscode.workspace.workspaceFolders;
	if (!folders || folders.length === 0) {
		// No workspace open — allow absolute path but warn via confirmation UI only.
		return;
	}

	const target = normalizeFsPath(uri.fsPath);
	const inside = folders.some((folder) => {
		const root = normalizeFsPath(folder.uri.fsPath);
		return target === root || target.startsWith(root + path.sep);
	});

	if (!inside) {
		throw new Error(
			`Refusing to delete path outside the workspace: ${uri.fsPath}. ` +
				`Only files inside open workspace folders can be deleted with this tool.`
		);
	}
}

function normalizeFsPath(fsPath: string): string {
	// Keep platform separators; lowercase drive letter on Windows-style paths.
	if (fsPath.length >= 2 && fsPath[1] === ':') {
		return fsPath[0].toLowerCase() + fsPath.slice(1);
	}
	return fsPath;
}

async function resolveExistingUri(inputPath: string): Promise<vscode.Uri> {
	const trimmed = inputPath.trim();
	if (!trimmed) {
		throw new Error('path is required and must not be empty.');
	}

	if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || path.isAbsolute(trimmed)) {
		return resolveWorkspaceUri(trimmed);
	}

	const folders = vscode.workspace.workspaceFolders;
	if (!folders || folders.length === 0) {
		throw new Error(
			`Relative path "${trimmed}" cannot be resolved because no workspace folder is open. Provide an absolute path.`
		);
	}

	// In multi-root workspaces, pick the first path that exists.
	const candidates = folders.map((folder) => vscode.Uri.joinPath(folder.uri, trimmed));
	for (const candidate of candidates) {
		try {
			await vscode.workspace.fs.stat(candidate);
			assertInsideWorkspace(candidate);
			return candidate;
		} catch {
			// try next
		}
	}

	// None exist — return first candidate so delete error message is clear.
	const fallback = candidates[0];
	assertInsideWorkspace(fallback);
	return fallback;
}

type PathKind = 'file' | 'directory' | 'unknown';

interface ConfirmationTarget {
	/** Path as provided / best-effort display */
	inputPath: string;
	/** Absolute fs path when resolvable */
	absolutePath: string;
	uri: vscode.Uri | undefined;
	kind: PathKind;
	exists: boolean;
}

function kindFromStat(stat: vscode.FileStat | undefined): PathKind {
	if (!stat) {
		return 'unknown';
	}
	return (stat.type & vscode.FileType.Directory) !== 0 ? 'directory' : 'file';
}

function kindLabel(kind: PathKind): string {
	switch (kind) {
		case 'directory':
			return 'directory';
		case 'file':
			return 'file';
		default:
			return 'path';
	}
}

/**
 * Best-effort resolution for confirmation UI. Never throws.
 */
async function resolveConfirmationTarget(inputPath: string): Promise<ConfirmationTarget> {
	const trimmed = inputPath.trim();
	if (!trimmed) {
		return {
			inputPath: '(missing path)',
			absolutePath: '(missing path)',
			uri: undefined,
			kind: 'unknown',
			exists: false,
		};
	}

	try {
		const uri = await resolveExistingUri(trimmed);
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
			exists: Boolean(stat),
		};
	} catch {
		// Still try to show an absolute path without existence / workspace checks.
		try {
			if (path.isAbsolute(trimmed)) {
				return {
					inputPath: trimmed,
					absolutePath: trimmed,
					uri: vscode.Uri.file(trimmed),
					kind: 'unknown',
					exists: false,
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
					exists: false,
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
			exists: false,
		};
	}
}

function buildConfirmationMessage(
	target: ConfirmationTarget,
	recursive: boolean
): vscode.MarkdownString {
	const message = new vscode.MarkdownString();
	message.supportThemeIcons = true;
	const label = kindLabel(target.kind);

	message.appendMarkdown(`Delete ${label}:\n\n`);
	message.appendCodeblock(target.absolutePath, 'text');

	if (target.kind === 'directory') {
		if (recursive) {
			message.appendMarkdown(
				`\n\n$(warning) **Recursive:** the directory and **all of its contents** will be removed.`
			);
		} else {
			message.appendMarkdown(
				`\n\n$(info) This path is a directory. Deletion requires \`recursive: true\` or the tool will fail.`
			);
		}
	} else if (recursive) {
		message.appendMarkdown(
			`\n\n**Recursive:** yes (needed if the path is a non-empty directory).`
		);
	}

	if (!target.exists) {
		message.appendMarkdown(
			`\n\n$(info) Path was not found during confirmation; the tool will re-check at invoke time.`
		);
	}

	message.appendMarkdown(
		`\n\nPrefers **Trash** when the OS supports it; falls back to permanent delete.`
	);

	return message;
}

function buildInvocationMessage(target: ConfirmationTarget): vscode.MarkdownString {
	const label = kindLabel(target.kind);
	const md = new vscode.MarkdownString(
		`$(trash) Deleting ${label} \`${target.absolutePath}\`…`
	);
	md.supportThemeIcons = true;
	return md;
}

function buildPastTenseMessage(
	target: ConfirmationTarget,
	usedTrash: boolean
): vscode.MarkdownString {
	const label = kindLabel(target.kind);
	const trashNote = usedTrash ? ' (trash)' : ' (permanent)';
	const md = new vscode.MarkdownString(
		`$(check) Deleted ${label} \`${target.absolutePath}\`${trashNote}`
	);
	md.supportThemeIcons = true;
	return md;
}

export class DeleteFileTool implements vscode.LanguageModelTool<DeleteFileParameters> {
	async prepareInvocation(
		options: vscode.LanguageModelToolInvocationPrepareOptions<DeleteFileParameters>,
		_token: vscode.CancellationToken
	): Promise<vscode.PreparedToolInvocation> {
		const inputPath = options.input.path?.trim() || '';
		const recursive = options.input.recursive === true;
		const target = await resolveConfirmationTarget(inputPath);

		const title =
			target.kind === 'directory' ? 'Confirm deleting directory' : 'Confirm deleting file';

		const confirmationMessages: vscode.LanguageModelToolConfirmationMessages = {
			title,
			message: buildConfirmationMessage(target, recursive),
			// Proposed: toolInvocationApproveCombination — remember this path combination
			approveCombination: {
				message: `Always allow deleting \`${target.absolutePath}\``,
				arguments: JSON.stringify({
					path: target.absolutePath,
					...(recursive ? { recursive: true } : {}),
				}),
			},
		};

		return {
			invocationMessage: buildInvocationMessage(target),
			// Proposed: chatParticipantPrivate — past-tense line in chat after completion
			pastTenseMessage: buildPastTenseMessage(target, true),
			confirmationMessages,
		};
	}

	async invoke(
		options: vscode.LanguageModelToolInvocationOptions<DeleteFileParameters>,
		_token: vscode.CancellationToken
	): Promise<vscode.LanguageModelToolResult> {
		const inputPath = options.input.path;
		if (typeof inputPath !== 'string' || !inputPath.trim()) {
			throw new Error('path is required and must be a non-empty string.');
		}

		const recursive = options.input.recursive === true;
		const uri = await resolveExistingUri(inputPath);

		let stat: vscode.FileStat;
		try {
			stat = await vscode.workspace.fs.stat(uri);
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			throw new Error(
				`Path does not exist or is not accessible: ${uri.fsPath}. ${message} ` +
					`Verify the path and retry. Prefer absolute paths inside the workspace.`
			);
		}

		const isDirectory = (stat.type & vscode.FileType.Directory) !== 0;

		if (isDirectory && !recursive) {
			// Check if empty; empty dirs can be deleted without recursive on some FS,
			// but vscode.workspace.fs.delete typically needs recursive for directories.
			throw new Error(
				`"${uri.fsPath}" is a directory. Set recursive=true to delete a directory and its contents, ` +
					`or delete individual files instead.`
			);
		}

		const deleteOptions = {
			recursive: isDirectory ? true : recursive,
			useTrash: true,
		};

		let usedTrash = true;
		try {
			await vscode.workspace.fs.delete(uri, deleteOptions);
		} catch (trashErr) {
			// Some providers (remote FS, certain mounts) do not support trash.
			try {
				usedTrash = false;
				await vscode.workspace.fs.delete(uri, {
					...deleteOptions,
					useTrash: false,
				});
			} catch (err) {
				const trashMessage = trashErr instanceof Error ? trashErr.message : String(trashErr);
				const message = err instanceof Error ? err.message : String(err);
				throw new Error(
					`Failed to delete ${uri.fsPath}: ${message}` +
						(trashMessage !== message ? ` (trash attempt: ${trashMessage})` : '')
				);
			}
		}

		const kind = isDirectory ? 'directory' : 'file';
		const summary =
			`Successfully deleted ${kind}: ${uri.fsPath}` +
			(usedTrash ? ' (moved to trash).' : ' (permanently deleted; trash not supported).');

		const target: ConfirmationTarget = {
			inputPath: inputPath.trim(),
			absolutePath: uri.fsPath,
			uri,
			kind: isDirectory ? 'directory' : 'file',
			exists: true,
		};

		const parts = [new vscode.LanguageModelTextPart(summary)];

		// Proposed: chatParticipantPrivate — richer chat presentation when host supports it
		const ExtendedResult = (
			vscode as typeof vscode & {
				ExtendedLanguageModelToolResult?: typeof vscode.ExtendedLanguageModelToolResult;
			}
		).ExtendedLanguageModelToolResult;

		if (ExtendedResult) {
			const result = new ExtendedResult(parts);
			result.toolResultMessage = buildPastTenseMessage(target, usedTrash);
			result.toolResultDetails = [uri];
			result.hasError = false;
			return result;
		}

		return new vscode.LanguageModelToolResult(parts);
	}
}
