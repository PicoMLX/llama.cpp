<script lang="ts">
	import { tint } from './catalog-values';
	import {
		Activity,
		Calendar,
		ChartColumn,
		Check,
		CircleCheck,
		Clock,
		Folder,
		Heart,
		Image,
		Info,
		Star
	} from '@lucide/svelte';

	let { color, name }: { name: unknown; color?: unknown } = $props();
	// SF Symbols have no browser font. Translate common names to the icons used by WebUI.
	const icons = new Map([
		['photo', Image],
		['calendar', Calendar],
		['chart.bar', ChartColumn],
		['checkmark', Check],
		['checkmark.circle', CircleCheck],
		['clock', Clock],
		['folder', Folder],
		['heart', Heart],
		['info.circle', Info],
		['star', Star],
		['waveform.path.ecg', Activity]
	]);
	let Icon = $derived(
		typeof name === 'string' ? icons.get(name.replace(/\.fill$/, '')) : undefined
	);
</script>

{#if Icon}
	<Icon aria-hidden="true" color={tint(color)} size={16} />
{/if}
