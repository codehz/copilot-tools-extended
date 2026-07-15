/*---------------------------------------------------------------------------------------------
 * Minimal proposed API surface used by this extension.
 * Full definition: microsoft/vscode src/vscode-dts/vscode.proposed.chatParticipantPrivate.d.ts
 * Requires package.json: "enabledApiProposals": ["chatParticipantPrivate"]
 *--------------------------------------------------------------------------------------------*/

declare module 'vscode' {
	export interface PreparedToolInvocation {
		/**
		 * Message shown after the tool finishes (past tense).
		 * Proposed: chatParticipantPrivate
		 */
		pastTenseMessage?: string | MarkdownString;

		/**
		 * Controls whether the tool invocation is shown in chat.
		 * Proposed: chatParticipantPrivate
		 */
		presentation?: 'hidden' | 'hiddenAfterComplete' | undefined;
	}

	/**
	 * Tool result with optional user-facing presentation metadata.
	 * Proposed: chatParticipantPrivate
	 */
	export class ExtendedLanguageModelToolResult extends LanguageModelToolResult {
		toolResultMessage?: string | MarkdownString;
		toolResultDetails?: Array<Uri | Location>;
		toolMetadata?: unknown;
		/** Whether there was an error calling the tool. The tool may still have partially succeeded. */
		hasError?: boolean;
	}
}
