<script lang="ts">
	import { cn, type WithElementRef } from "#lib/ui/utils.js";
	import type { HTMLAttributes } from "svelte/elements";

	let {
		ref = $bindable(null),
		class: className,
		style,
		code,
		wrap = false,
		children,
		...restProps
	}: WithElementRef<HTMLAttributes<HTMLPreElement>> & {
		code?: string;
		wrap?: boolean;
	} = $props();
</script>

{#snippet content()}
	<code
		data-slot="code-block-code"
		class="grid min-h-lh min-w-max grid-cols-1 content-start in-data-wrap:min-w-0"
	>
		{#if code !== undefined}
			{code}
		{:else}
			{@render children?.()}
		{/if}
	</code>
{/snippet}

<!-- Whitespace inside a <pre> is rendered, so its content is a snippet defined outside it, where Svelte trims whitespace as usual. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<pre
	bind:this={ref}
	data-slot="code-block-content"
	data-wrap={wrap || undefined}
	dir="ltr"
	tabindex={0}
	{style}
	class={cn(
		"px-3 py-3 leading-relaxed group-data-[size=sm]/code-block:px-2.5 group-data-[size=sm]/code-block:py-2.5 min-h-0 min-w-0 scroll-fade-x scrollbar-thin overflow-auto text-start font-mono outline-none data-wrap:scroll-fade-y data-wrap:overflow-x-hidden data-wrap:overflow-y-auto data-wrap:wrap-anywhere data-wrap:whitespace-pre-wrap",
		className
	)}
	{...restProps}>{@render content()}</pre>
