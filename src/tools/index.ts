import * as vscode from 'vscode';
import { DELETE_FILE_TOOL_NAME, DeleteFileTool } from './deleteFile';

export function registerTools(context: vscode.ExtensionContext): void {
	context.subscriptions.push(
		vscode.lm.registerTool(DELETE_FILE_TOOL_NAME, new DeleteFileTool())
	);
}

export { DELETE_FILE_TOOL_NAME, DeleteFileTool } from './deleteFile';
