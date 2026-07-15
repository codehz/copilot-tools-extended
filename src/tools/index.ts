import * as vscode from 'vscode';
import { DELETE_FILE_TOOL_NAME, DeleteFileTool } from './deleteFile';
import { OVERWRITE_FILE_TOOL_NAME, OverwriteFileTool } from './overwriteFile';

export function registerTools(context: vscode.ExtensionContext): void {
	context.subscriptions.push(
		vscode.lm.registerTool(DELETE_FILE_TOOL_NAME, new DeleteFileTool()),
		vscode.lm.registerTool(OVERWRITE_FILE_TOOL_NAME, new OverwriteFileTool())
	);
}

export { DELETE_FILE_TOOL_NAME, DeleteFileTool } from './deleteFile';
export { OVERWRITE_FILE_TOOL_NAME, OverwriteFileTool } from './overwriteFile';
