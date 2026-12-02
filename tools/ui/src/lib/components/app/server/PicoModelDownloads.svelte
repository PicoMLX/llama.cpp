<script lang="ts" module>
	interface DownloadDetails {
		models: Array<{
			model_id: string;
			model_name: string;
			state: string;
			progress?: number | null;
		}>;
		can_open_settings: boolean;
		open_settings_url?: string;
	}
	export interface PicoDownloadStatus extends DownloadDetails {
		has_chat_model: boolean;
	}
</script>

<script lang="ts">
	import { ArrowDownToLine, Package, Settings2 } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button';
	import { i18n, t } from '$lib/i18n';

	const modelSettingsUrl = 'picoaiserver://settings/models';

	let { reconnecting, status }: { status: DownloadDetails; reconnecting: boolean } = $props();

	const host = window.location.hostname;
	const loopback = host === 'localhost' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host);
	let canOpenSettings = $derived(
		loopback && status.can_open_settings && status.open_settings_url === modelSettingsUrl
	);
	let hasActiveDownload = $derived(
		status.models.some(({ state }) => ['queued', 'downloading', 'cancelling'].includes(state))
	);
	let help = $derived(
		hasActiveDownload
			? t('pico.setup.message')
			: status.models.length > 0
				? t(canOpenSettings ? 'pico.setup.failed_local' : 'pico.setup.failed_remote')
				: t(canOpenSettings ? 'pico.downloads.empty_local' : 'pico.downloads.empty_remote')
	);
	let percent = $derived(new Intl.NumberFormat(i18n.locale, { style: 'percent' }));

	const labels: Record<string, string> = {
		cancelling: 'pico.downloads.cancelling',
		downloading: 'pico.downloads.starting',
		error: 'pico.setup.failed',
		queued: 'pico.downloads.queued',
		stopped: 'pico.downloads.stopped'
	};

	function downloadProgress(progress: number | null | undefined): number | undefined {
		return typeof progress === 'number' && Number.isFinite(progress)
			? Math.max(0, Math.min(progress, 1))
			: undefined;
	}
</script>

<main class="flex min-h-dvh items-center justify-center bg-muted/30 px-4 py-8">
	<section
		aria-labelledby="pico-downloads-title"
		class="w-full max-w-[27rem] overflow-hidden rounded-xl border bg-card shadow-lg shadow-black/5 dark:shadow-black/20"
	>
		<header class="flex items-center gap-3 border-b bg-muted/45 px-5 py-3.5">
			<div
				class="grid size-8 shrink-0 place-items-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400"
			>
				<ArrowDownToLine aria-hidden="true" class="size-4" />
			</div>

			<h1 class="text-base font-semibold" id="pico-downloads-title">{t('pico.downloads.title')}</h1>
		</header>

		{#if status.models.length}
			<ul aria-label={t('pico.downloads.title')} class="max-h-[45dvh] overflow-y-auto px-5">
				{#each status.models as model (model.model_id)}
					{@const downloading = model.state === 'downloading'}
					{@const progress = downloadProgress(model.progress)}
					<li class="flex items-start gap-3">
						<div
							class="mt-3.5 grid size-9 shrink-0 place-items-center rounded-lg border bg-muted/40 text-muted-foreground"
						>
							<Package aria-hidden="true" class="size-[19px]" />
						</div>

						<div class="min-w-0 flex-1 py-3.5 [li+li>&]:border-t">
							<p class="text-sm font-semibold wrap-anywhere">{model.model_name}</p>

							{#if downloading}
								<progress
									aria-label={model.model_name}
									class="mt-2 block h-1.5 w-full"
									max="1"
									value={progress}
								></progress>
							{/if}

							<p
								class:text-destructive={model.state === 'error'}
								class:text-muted-foreground={model.state !== 'error'}
								class="mt-1 text-xs tabular-nums"
							>
								{downloading && progress !== undefined && progress > 0
									? percent.format(progress)
									: t(labels[model.state] ?? 'pico.setup.waiting')}
							</p>
						</div>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="px-5 pt-4 text-sm font-semibold">{t('pico.models.empty')}</p>
		{/if}

		<div
			class:border-t={status.models.length}
			class:pt-1={!status.models.length}
			class:pt-4={status.models.length}
			class="flex flex-wrap items-center justify-between gap-3 px-5 pb-4"
		>
			<p class="text-sm leading-relaxed text-muted-foreground" role="status">
				{reconnecting ? t('pico.setup.connecting') : help}
			</p>

			{#if canOpenSettings && !hasActiveDownload}
				<Button href={modelSettingsUrl} size="sm" variant="secondary">
					<Settings2 aria-hidden="true" />
					{t('pico.downloads.open_settings')}
				</Button>
			{/if}
		</div>
	</section>
</main>

<style>
	progress {
		appearance: none;
		overflow: hidden;
		border: 0;
		border-radius: 9999px;
		background: var(--muted);
		color: var(--color-blue-500);
	}
	progress::-webkit-progress-bar {
		background: transparent;
	}
	progress::-webkit-progress-value {
		border-radius: 9999px;
		background: currentColor;
	}
	progress::-moz-progress-bar {
		border-radius: 9999px;
		background: currentColor;
	}
	progress:indeterminate {
		background: linear-gradient(currentColor, currentColor) left / 28% 100% no-repeat var(--muted);
	}
	@media (prefers-reduced-motion: no-preference) {
		progress:indeterminate {
			animation: download-progress 1.65s ease-in-out infinite alternate;
		}
	}
	@keyframes download-progress {
		to {
			background-position: right;
		}
	}
</style>
