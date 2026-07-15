/*---------------------------------------------------------------------------------------------
 * Minimal proposed API surface used by this extension.
 * Full definition: microsoft/vscode src/vscode-dts/vscode.proposed.toolInvocationApproveCombination.d.ts
 * Requires package.json: "enabledApiProposals": ["toolInvocationApproveCombination"]
 *--------------------------------------------------------------------------------------------*/

declare module 'vscode' {
	export interface LanguageModelToolConfirmationMessages {
		/**
		 * When set, a button allows approving this particular tool+arguments combination.
		 * Proposed: toolInvocationApproveCombination
		 */
		approveCombination?: {
			message: string | MarkdownString;
			arguments?: string;
		};
	}
}
