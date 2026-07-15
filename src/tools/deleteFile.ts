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

export class DeleteFileTool implements vscode.LanguageModelTool<DeleteFileParameters> {
	async prepareInvocation(
		options: vscode.LanguageModelToolInvocationPrepareOptions<DeleteFileParameters>,
		_token: vscode.CancellationToken
	): Promise<vscode.PreparedToolInvocation> {
		const targetPath = options.input.path?.trim() || '(missing path)';
		const recursive = options.input.recursive === true;

		const message = new vscode.MarkdownString();
		message.appendMarkdown(`Delete the following path?\n\n`);
		message.appendCodeblock(targetPath, 'text');
		if (recursive) {
			message.appendMarkdown(`\n\n**Recursive:** yes (directories and contents will be removed).`);
		}

		return {
			invocationMessage: `Deleting ${targetPath}`,
			confirmationMessages: {
				title: 'Delete file',
				message,
			},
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
		return new vscode.LanguageModelToolResult([
			new vscode.LanguageModelTextPart(
				`Successfully deleted ${kind}: ${uri.fsPath}` +
					(usedTrash ? ' (moved to trash).' : ' (permanently deleted; trash not supported).')
			),
		]);
	}
}
