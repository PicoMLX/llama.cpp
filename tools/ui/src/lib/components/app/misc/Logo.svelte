<script>
	import upstreamLogo from '$lib/assets/logo.svg?raw';
	import picoBadge from '$lib/assets/pico-badge.svg?raw';
	import { IS_PICO_BUILD } from '$lib/constants/app.constants';

	const logoMark = IS_PICO_BUILD ? picoBadge : upstreamLogo;
	let { class: className = '', style = '' } = $props();
</script>

<div class={className} {style}>
	{@html logoMark}
</div>

<style>
	div :global(svg) {
		width: var(--size, 1rem);
		height: var(--size, 1rem);
	}
</style>
