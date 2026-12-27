<script lang="ts">
	import { Skeleton } from '$core/components/ui/skeleton';
	import { m } from '$paraglide/messages.js';

	interface Props {
		rows?: number;
	}

	let { rows = 9 }: Props = $props();

	const WIDTHS = ['62%', '78%', '54%', '70%', '84%', '58%', '74%', '66%', '80%'];
</script>

<div class="lsk" aria-busy="true" role="status">
	<span class="sr-only">{m.mail_list_loading()}</span>
	{#each Array.from({ length: rows }, (_, i) => i) as i (i)}
		<div class="lsk-row" aria-hidden="true">
			<Skeleton shape="avatar" />
			<div class="lsk-tx">
				<div class="lsk-top">
					<Skeleton width="34%" height={9} />
					<Skeleton width={44} height={9} />
				</div>
				<Skeleton width={WIDTHS[i % WIDTHS.length]} height={9} />
			</div>
		</div>
	{/each}
</div>

<style>
	.lsk-row {
		display: grid;
		grid-template-columns: var(--label-h) minmax(0, 1fr);
		min-height: var(--row-h);
		gap: 0 10px;
		padding: 9px 14px 10px 13px;
		border-bottom: 1px solid var(--border-row);
	}
	.lsk-tx {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding-top: 3px;
	}
	.lsk-top {
		display: flex;
		justify-content: space-between;
		gap: 12px;
	}
	@media (max-width: 1000px) {
		.lsk-row {
			padding: 12px 12px 12px 10px;
		}
	}
</style>
