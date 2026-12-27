<script lang="ts">
	import { Button } from '$core/components/ui/button';
	import { Spinner } from '$core/components/ui/spinner';
	import { m } from '$paraglide/messages.js';
	import { page } from '$app/state';
	import Icon from '$core/components/Icon.svelte';
	import { apiBlobPut } from '$core/api/client';
	import { Avatar } from '$core/components/ui/avatar';
	import SecHead from '../SecHead.svelte';
	import Row from '../Row.svelte';
	import TextInput from '../TextInput.svelte';
	import { Badge } from '$core/components/ui/badge';
	import Card from '../Card.svelte';
	import { memberRoleLabel } from '../memberRole';
	import { initialsFor } from '$core/mail/initials';
	import { sha256B64 } from '$core/mail/send';
	import { workspaces } from '$core/stores/workspaces.svelte';
	import { auth } from '$core/stores/auth.svelte';
	import {
		updateMe,
		requestAvatarUploadUrl,
		commitAvatar,
		deleteAvatar
	} from '$core/api/me';

	interface Props {
		email: string;
		dirty?: boolean;
		save?: () => Promise<void>;
		onEdit?: () => void;
	}

	let {
		email,
		dirty = $bindable(false),
		save = $bindable(async () => {}),
		onEdit
	}: Props = $props();

	const ACCEPTED_AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
	const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

	let displayName = $state(auth.fullName ?? '');
	let initialDisplayName = $state(auth.fullName ?? '');
	let displayNameDirty = $derived(displayName.trim() !== initialDisplayName.trim());

	$effect(() => {
		const next = auth.fullName ?? '';
		if (next !== initialDisplayName && !displayNameDirty) {
			displayName = next;
			initialDisplayName = next;
		}
	});

	const roleLabel = $derived.by(() => {
		const type = workspaces.workspace?.type;
		if (type !== 'family' && type !== 'business') return null;
		return workspaces.myRole ? memberRoleLabel(workspaces.myRole) : null;
	});

	const addressesHref = $derived(`/u/${page.params.slot ?? '0'}/settings/addresses`);

	$effect(() => {
		dirty = displayNameDirty;
	});

	async function flushSave(): Promise<void> {
		if (!displayNameDirty) return;
		const updated = await updateMe({ fullName: displayName.trim() });
		auth.applyMe(updated);
		initialDisplayName = updated.fullName;
	}

	$effect(() => {
		save = flushSave;
	});

	let avatarBusy = $state(false);
	let avatarError = $state<string | null>(null);
	let fileInputRef: HTMLInputElement | undefined = $state();

	function triggerPick() {
		avatarError = null;
		fileInputRef?.click();
	}

	async function onAvatarPicked(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		if (!ACCEPTED_AVATAR_TYPES.includes(file.type)) {
			avatarError = m.settings_profile_avatar_type();
			return;
		}
		if (file.size > MAX_AVATAR_BYTES) {
			avatarError = m.settings_signature_image_size({ size: (MAX_AVATAR_BYTES / 1024 / 1024).toFixed(0) });
			return;
		}
		avatarBusy = true;
		try {
			const bytes = new Uint8Array(await file.arrayBuffer());
			const grant = await requestAvatarUploadUrl({
				sizeBytes: bytes.byteLength,
				sha256: await sha256B64(bytes),
				contentType: file.type
			});
			await apiBlobPut(grant.uploadPath, new Blob([bytes as BlobPart]));
			const me = await commitAvatar(grant.objectKey);
			auth.applyMe(me);
		} catch (err) {
			avatarError = err instanceof Error ? err.message : m.settings_profile_avatar_upload_failed();
		} finally {
			avatarBusy = false;
		}
	}

	async function onAvatarClear() {
		avatarError = null;
		avatarBusy = true;
		try {
			const me = await deleteAvatar();
			auth.applyMe(me);
		} catch (err) {
			avatarError = err instanceof Error ? err.message : m.settings_profile_avatar_remove_failed();
		} finally {
			avatarBusy = false;
		}
	}

	const initials = $derived(initialsFor(displayName || auth.fullName, email));
</script>

<SecHead desc={m.settings_profile_desc()} />

<Card>
	<div class="profile" id="photo">
		<div class="pf-avwrap">
			<Avatar
				{initials}
				src={auth.avatarUrl}
				fit="cover"
				size={64}
				bg="var(--pine-100)"
				fg="var(--pine-700)"
				class="pf-av"
			/>
			<Button
				variant="primary"
				size="icon-xs"
				class="pf-avedit"
				title={m.settings_profile_change_photo()}
				onclick={triggerPick}
				disabled={avatarBusy}
			>
				{#if avatarBusy}
					<Spinner size={14} />
				{:else}
					<Icon icon="camera" size={14} />
				{/if}
			</Button>
			{#if auth.avatarUrl}
				<Button
					variant="neutral"
					size="icon-xs"
					class="pf-avclear"
					title={m.settings_profile_remove_avatar()}
					onclick={onAvatarClear}
					disabled={avatarBusy}
				>
					<Icon icon="trash" size={12} />
				</Button>
			{/if}
			<input
				bind:this={fileInputRef}
				type="file"
				accept="image/jpeg,image/png,image/webp"
				onchange={onAvatarPicked}
				class="hidden-input"
			/>
		</div>
		<div class="pf-info">
			<div class="pf-name">{displayName || email}</div>
			<div class="pf-mail">{email}</div>
			{#if roleLabel}
				<div class="pf-tags">
					<Badge tone="brand" status>{roleLabel}</Badge>
				</div>
			{/if}
			{#if avatarError}
				<div class="pf-error">{avatarError}</div>
			{/if}
		</div>
	</div>
	<Row id="display-name" t={m.settings_profile_display_name()} d={m.settings_profile_display_name_desc()}>
		<TextInput
			w="mid"
			value={displayName}
			onChange={(v) => {
				displayName = v;
				onEdit?.();
			}}
		/>
	</Row>
</Card>

<Card title={m.settings_nav_addresses()}>
	<Row id="addresses" t={m.settings_profile_addresses()} d={m.settings_profile_addresses_desc()}>
		<Button variant="neutral" size="sm" href={addressesHref}>{m.settings_manage()}<Icon icon="next" size={14} /></Button>
	</Row>
</Card>

<style>
	.hidden-input {
		display: none;
	}
	.pf-avwrap {
		position: relative;
		display: inline-flex;
	}
	:global(.pf-avclear) {
		position: absolute;
		top: -6px;
		right: -6px;
		width: 22px;
		height: 22px;
		border-radius: var(--radius-control);
		background: var(--bg-raised);
		border: 1px solid var(--border-strong);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
		corner-shape: var(--corner-control);
	}
	.pf-error {
		color: var(--warning-700);
		margin-top: 6px;
		font-size: 12.5px;
	}
</style>
