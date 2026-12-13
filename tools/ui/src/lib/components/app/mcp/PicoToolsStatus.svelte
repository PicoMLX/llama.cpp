<script lang="ts">
	import { Loader2 } from '@lucide/svelte';
	import { Button } from '$lib/components/ui/button';
	import { toolsStore } from '$lib/stores/tools.svelte';
</script>

{#if toolsStore.picoToolsLoading}
	<div class="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground" role="status">
		<Loader2 aria-hidden="true" class="size-4 motion-safe:animate-spin" />
		Loading Pico tools…
	</div>
{:else if toolsStore.picoToolsError}
	<div class="flex items-center justify-between gap-2 px-2 text-sm text-muted-foreground">
		<span role="alert">{toolsStore.picoToolsError}</span>

		<Button
			aria-label="Retry loading Pico tools"
			onclick={() => void toolsStore.fetchPicoTools()}
			size="sm"
			type="button"
			variant="link">Retry</Button
		>
	</div>
{/if}
