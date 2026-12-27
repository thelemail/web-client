<script lang="ts">
	import '$core/styles/patterns.css';
	let {
		label,
		data,
		max,
		format = String
	}: {
		label: string;
		data: { label: string; value: number }[];
		max?: number;
		format?: (value: number) => string;
	} = $props();
	const ceiling = $derived(Math.max(1, max ?? Math.max(...data.map((point) => point.value))));
</script>

<figure class="ui-chart">
	<figcaption>{label}</figcaption>
	<dl>
		{#each data as point (point.label)}
			<dt>{point.label}</dt>
			<dd>
				<span aria-hidden="true">
					<i style:--fraction={Math.min(1, Math.max(0, point.value / ceiling))}></i>
				</span>
				{format(point.value)}
			</dd>
		{/each}
	</dl>
</figure>
