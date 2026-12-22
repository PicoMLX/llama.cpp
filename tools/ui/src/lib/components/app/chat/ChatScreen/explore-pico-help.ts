import { examplePrompts } from './explore-pico';
import { Activity, FileText, Highlighter, Layers, MessagesSquare, Wrench } from '@lucide/svelte';
import { SETTINGS_SECTION_SLUGS } from '$lib/constants';
import {
	agenticStore,
	chatStorageStore,
	conversationsStore,
	modelsStore,
	serverStore,
	settingsStore,
	toolsStore
} from '$lib/stores';

export const helpDestinations = {
	chats: { label: 'Open Data settings', section: SETTINGS_SECTION_SLUGS.DATA },
	pdf: { label: 'Open scan settings', section: SETTINGS_SECTION_SLUGS.ADVANCED }
} as const;
export type HelpDestination = (typeof helpDestinations)[keyof typeof helpDestinations];

/** Use the same local state as the composer. Opening Help never starts a request. */
export function picoHelpTopics(mapsAvailable: boolean, offline = false) {
	const canSwitch = serverStore.supportsModelSelection;
	const canConfigure =
		toolsStore.getPicoTool('pico_change_setting')?.app?.resourceUri === 'ui://pico/settings-change';
	const model = modelsStore.activeModelId;
	const pdfAsImage =
		settingsStore.config.pdfAsImage && model && modelsStore.props.modelSupportsVision(model);
	const serverChats = chatStorageStore.isServer;
	const canSync = chatStorageStore.available;
	const canDiagnose =
		!offline &&
		canSync &&
		agenticStore.getConfig(settingsStore.config).enabled &&
		toolsStore.allTools.some(
			(entry) =>
				entry.pico?.name === 'pico_diagnostics' &&
				entry.pico.modelVisible !== false &&
				conversationsStore.preferences.isToolActive(entry)
		);

	return [
		{
			action: canSwitch
				? 'Compare models'
				: canConfigure
					? 'Ask about this setting'
					: 'Draft a request',
			answer: canSwitch
				? 'Yes. Open the model picker next to the Send button to see which models you can use.'
				: 'Web Chat uses one default model. An administrator can enable model selection in Web Chat settings on the server Mac.',
			icon: Layers,
			id: 'models',
			keywords: 'change select choose picker llm inference',
			prompt: canSwitch
				? 'Help me choose a model for summarizing long documents.'
				: canConfigure
					? 'Explain what changes for other people if I enable model selection in Web Chat.'
					: 'Write a short note asking my Pico administrator to enable model selection for our team.',
			question: 'Can I switch models?',
			steps: canSwitch
				? [
						'Open the model picker in the message box.',
						'Choose an available model, then send your message.'
					]
				: canConfigure
					? [
							'On the server Mac, open Pico Server Settings and select Web Chat.',
							'Turn on “Allow users to switch models”.',
							'Reload Web Chat to see the model picker.'
						]
					: [
							'Ask the server owner to enable model selection.',
							'Once enabled, reload Web Chat and open the model picker in the message box.'
						]
		},
		{
			action: 'Draft a PDF question',
			answer: offline
				? 'When Pico reconnects, attach a PDF with the + button. Scans need a vision model and “Parse PDF as image” in Advanced settings.'
				: pdfAsImage
					? 'Attach a PDF with the + button, then ask a question. Your current model can read the pages as images, including diagrams and scans.'
					: 'Attach a PDF with the + button, then ask a question. Pico reads the text by default. For scanned pages, use a vision model and turn on “Parse PDF as image”.',
			icon: FileText,
			id: 'pdf',
			keywords: 'file upload document read summarize tables scanned image attachment',
			prompt: 'Summarize the attached PDF in three points. Include the page number for each point.',
			question: 'How do I ask about a PDF?',
			steps: [
				'Choose + and select Add files to attach your PDF.',
				'Wait for the file to appear next to your message.',
				'Ask about a specific page or request a summary.'
			]
		},
		{
			action: '',
			answer: serverChats
				? 'Pico saves chats on this server under your account. Request recording is a separate setting.'
				: 'This browser saves your conversations. They don’t sync to other devices. The server’s request recording is a separate setting.',
			icon: MessagesSquare,
			id: 'chats',
			keywords: 'sync phone sign-in data privacy history storage account device recording continue',
			prompt: '',
			question: 'Where are my chats saved?',
			steps: serverChats
				? [
						'On a device that can reach this server, open the same Pico Server address.',
						'Sign in to the same account and select a conversation in the sidebar.'
					]
				: canSync
					? [
							'To sync new chats, open Settings and choose Data & devices.',
							'Under “Store chats in”, select Pico Server. Existing browser chats stay in this browser.'
						]
					: [
							'Use this browser to reopen a chat from the sidebar.',
							'For synced chats, ask the server owner about signing in.'
						]
		},
		{
			action: 'Try highlighting',
			answer:
				'Highlight a passage in a reply to ask a follow-up question without copying the whole answer.',
			icon: Highlighter,
			id: 'passage',
			keywords: 'highlight quote select follow-up',
			prompt: 'Explain how a rainbow forms in three short sentences so I can try highlighting one.',
			question: 'How do I ask about one sentence?',
			steps: [
				'Select a sentence in a reply and choose Highlight.',
				'Open the highlight and choose Ask about this.',
				'Add your question below the quote and send it.'
			]
		},
		{
			action: mapsAvailable ? 'Try Maps' : 'Try a chart',
			answer: mapsAvailable
				? 'Maps is available in this chat. Try asking for walking directions between two named places.'
				: 'The Tools menu shows which tools you can use. You can also work with text files or ask for a chart without calling a tool.',
			icon: Wrench,
			id: 'tools',
			keywords: 'permissions apps settings mcp enable maps search access approval',
			prompt: mapsAvailable ? examplePrompts.maps : examplePrompts.sales,
			question: 'Which tools can I use?',
			steps: [
				'Open the + menu and choose Tools.',
				'Check which tools are on for this conversation.',
				'If a tool is missing, ask the server owner about access.'
			]
		},
		{
			action: 'Ask about this error',
			answer: offline
				? 'Web Chat can’t reach a ready server. Check that Pico Server is running and that this device can reach its address.'
				: canDiagnose
					? 'Pico can check your own recent requests if recording is on. A request ID helps it find the right one.'
					: 'You can ask Pico to explain an error message. Leave out passwords, access keys and other sensitive details.',
			icon: Activity,
			id: 'diagnostics',
			keywords:
				'troubleshooting error slow timeout failed logs diagnostics stuck crash memory problem',
			prompt: canDiagnose
				? 'Can you check my last failed request and explain what happened? If there’s no record, tell me what information would help.'
				: 'Help me understand this error message from Web Chat. What should I try next?',
			question: 'Why did my last request fail?',
			steps: offline
				? [
						'Check the server address and network connection.',
						'When the server is ready, reload this page.'
					]
				: canDiagnose
					? [
							'Find the failed message in your chat.',
							'Include its request ID if one is shown.',
							'Ask Pico which part of the request failed.'
						]
					: [
							'Copy the error message.',
							'Paste it into your question and describe what you were trying to do.'
						]
		}
	].filter((topic) => !offline || ['pdf', 'chats', 'diagnostics', 'passage'].includes(topic.id));
}
