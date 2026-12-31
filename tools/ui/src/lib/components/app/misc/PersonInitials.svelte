<script lang="ts">
	import { cn } from '$lib/components/ui/utils.js';

	let { class: className, name }: { class?: string; name: string } = $props();

	const initials = $derived.by(() => {
		const words = name.trim().split(/\s+/);

		return [words[0], ...words.slice(1).slice(-1)]
			.map((word) => Array.from(word)[0] ?? '')
			.join('')
			.toUpperCase();
	});
</script>

<span
	aria-hidden="true"
	class={cn(
		'grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-xs font-medium text-secondary-foreground select-none',
		className
	)}>{initials}</span
>
