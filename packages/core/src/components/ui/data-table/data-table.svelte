<script lang="ts" generics="T">
	import '$core/styles/patterns.css';
	import type { Snippet } from 'svelte';
	import * as Table from '../table';
	import { Checkbox } from '../checkbox';
	import Icon from '$core/components/Icon.svelte';

	let {
		rows,
		columns,
		label,
		sort = $bindable(),
		selection = $bindable([]),
		identify,
		selectLabel = (row) => String(columns[0]?.value(row) ?? ''),
		cell,
		empty
	}: {
		rows: readonly T[];
		columns: readonly {
			key: string;
			label: string;
			value: (row: T) => string | number;
			sortable?: boolean;
			align?: 'start' | 'end';
		}[];
		label: string;
		sort?: { key: string; descending: boolean };
		selection?: string[];
		identify?: (row: T) => string;
		selectLabel?: (row: T) => string;
		cell?: Snippet<[T, string, string | number]>;
		empty?: Snippet;
	} = $props();

	const alignment = $derived(
		columns.map((col) => col.align ?? (rows.length && typeof col.value(rows[0]) === 'number' ? 'end' : 'start'))
	);
	const sorted = $derived.by(() => {
		const column = columns.find((c) => c.key === sort?.key);
		if (!column || column.sortable === false) return rows;
		const direction = sort?.descending ? -1 : 1;
		return [...rows].sort((a, b) => {
			const x = column.value(a);
			const y = column.value(b);
			return (
				direction *
				(typeof x === 'number' && typeof y === 'number'
					? x - y
					: String(x).localeCompare(String(y), undefined, { numeric: true }))
			);
		});
	});
</script>

<Table.Root aria-label={label} class="ui-data-table">
	<Table.Header>
		<Table.Row>
			{#if identify}<Table.Head class="ui-select-column" />{/if}
			{#each columns as col, index (col.key)}
				{@const active = col.key === sort?.key}
				<Table.Head data-align={alignment[index]} aria-sort={active ? (sort?.descending ? 'descending' : 'ascending') : undefined}>
					{#if col.sortable === false}{col.label}
					{:else}
						<button
							type="button"
							onclick={() => (sort = { key: col.key, descending: active && !sort?.descending })}
						>
							{col.label}<Icon
								size={15}
								icon={active ? (sort?.descending ? 'chevron-down' : 'chevron-up') : 'sort'}
							/>
						</button>
					{/if}
				</Table.Head>
			{/each}
		</Table.Row>
	</Table.Header>
	<Table.Body>
		{#each sorted as row (identify?.(row) ?? row)}
			{@const id = identify?.(row)}
			<Table.Row data-state={id && selection.includes(id) ? 'selected' : undefined}>
				{#if id !== undefined}
					<Table.Cell>
						<Checkbox
							aria-label={selectLabel(row)}
							checked={selection.includes(id)}
							onCheckedChange={(yes) =>
								(selection = yes ? [...selection, id] : selection.filter((v) => v !== id))}
						/>
					</Table.Cell>
				{/if}
				{#each columns as col, index (col.key)}
					<Table.Cell data-align={alignment[index]}>
						{#if cell}{@render cell(row, col.key, col.value(row))}{:else}{col.value(row)}{/if}
					</Table.Cell>
				{/each}
			</Table.Row>
		{:else}
			<Table.Row>
				<Table.Cell colspan={columns.length + Number(!!identify)}>{@render empty?.()}</Table.Cell>
			</Table.Row>
		{/each}
	</Table.Body>
</Table.Root>
