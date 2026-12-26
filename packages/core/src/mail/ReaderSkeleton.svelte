<script lang="ts">
	import { Skeleton } from '$core/components/ui/skeleton';
	import { m } from '$paraglide/messages.js';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import BodyPending from './BodyPending.svelte';
	import { faArrowLeft } from '@fortawesome/pro-regular-svg-icons';

	interface Props {
		onBack?: () => void;
	}

	let { onBack }: Props = $props();
</script>

<section class="reader" aria-busy="true">
	<div class="reader-bar sk-bar">
		<Button
			variant="ghost"
			size="icon-sm"
			class="rb-back"
			tooltip={m.mail_skeleton_back()}
			onclick={() => onBack?.()}
		>
			<Icon icon={faArrowLeft} size={17} />
		</Button>
		<Skeleton shape="control" width={86} />
		<Skeleton shape="control" width={94} />
		<Skeleton shape="control" width={90} />
		<div class="grow"></div>
		<Skeleton shape="control" width={32} />
		<Skeleton shape="control" width={32} />
		<Skeleton shape="control" width={32} />
	</div>
	<div class="reader-scroll">
		<div class="reader-inner">
			<div class="reader-h sk-h">
				<Skeleton shape="title" width="84%" />
				<Skeleton shape="title" width="51%" />
			</div>
			<div class="sk-meta">
				<Skeleton shape="avatar" width={46} height={46} />
				<div class="sk-meta-tx">
					<Skeleton width={130} height={14} />
					<Skeleton width={198} height={12} />
				</div>
				<Skeleton width={66} height={12} />
			</div>
			<div class="sk-body"><BodyPending label={m.mail_reader_loading_message()} /></div>
		</div>
	</div>
</section>

<style>
	.reader-bar.sk-bar { pointer-events: none; }
	.sk-bar :global(.rb-back) { pointer-events: auto; }
	.sk-h { display: grid; gap: var(--space-1); }
	.sk-meta {
		display: flex;
		align-items: center;
		gap: 13px;
		margin: 24px 0 20px;
	}
	.sk-meta-tx { flex: 1; min-width: 0; display: grid; gap: var(--space-2); }
	.sk-body { border-top: var(--hairline); padding-top: var(--space-6); }
</style>
