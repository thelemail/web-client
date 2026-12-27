<script lang="ts">
	import LoadState from '$core/components/LoadState.svelte';
	import { m } from '$paraglide/messages.js';
	import { page } from '$app/state';
	import Icon from '$core/components/Icon.svelte';
	import Row from '../Row.svelte';
	import Select from '../Select.svelte';
	import { Switch } from '$core/components/ui/switch';
	import { Badge } from '$core/components/ui/badge';
	import Card from '../Card.svelte';
	import SignatureEditor from './SignatureEditor.svelte';
	import Rich from '$core/i18n/Rich.svelte';
	import type { SignatureMode, SignatureDocImage } from '$core/mail/signatureCrypto';
	import { hostSignatureImages } from '$core/mail/signatureImages';
	import { hasRenderableHtml } from '$core/mail/signatureRegion';
	import { addresses } from '$core/stores/addresses.svelte';
	import { replyChoices } from '../addressModel';
	import { signatures } from '$core/stores/signatures.svelte';
	import { auth } from '$core/stores/auth.svelte';
	import { updateMe } from '$core/api/me';

	interface Props {
		dirty?: boolean;
		save?: () => Promise<void>;
		onEdit?: () => void;
	}

	let {
		dirty = $bindable(false),
		save = $bindable(async () => {}),
		onEdit
	}: Props = $props();

	const SAME_AS_SENDING_VALUE = '';

	let defaultReplyAddressId = $state<string>(auth.defaultReplyAddressId ?? SAME_AS_SENDING_VALUE);
	let initialDefaultReplyAddressId = $state<string>(auth.defaultReplyAddressId ?? SAME_AS_SENDING_VALUE);
	let defaultReplyDirty = $derived(defaultReplyAddressId !== initialDefaultReplyAddressId);

	$effect(() => {
		const next = auth.defaultReplyAddressId ?? SAME_AS_SENDING_VALUE;
		if (next !== initialDefaultReplyAddressId && !defaultReplyDirty) {
			defaultReplyAddressId = next;
			initialDefaultReplyAddressId = next;
		}
	});

	const identities = $derived(addresses.items);
	const primary = $derived(identities.find((a) => a.isPrimary) ?? identities[0] ?? null);

	let sigForAddressId = $state<string | null>(null);
	$effect(() => {
		if (!sigForAddressId && primary) {
			sigForAddressId = primary.id;
		} else if (sigForAddressId && !identities.find((a) => a.id === sigForAddressId)) {
			sigForAddressId = primary?.id ?? null;
		}
	});

	const sigIdentity = $derived(
		sigForAddressId ? identities.find((a) => a.id === sigForAddressId) ?? primary : primary
	);

	let signatureDirty = $state(false);
	let signatureMode = $state<SignatureMode>('rich');
	let signatureSource = $state('');
	let signatureBodyHtml = $state('');
	let signatureEnabled = $state(true);
	let signatureAppendOnReply = $state(true);
	let initialSignatureBodyHtml = $state('');
	let initialSignatureSource = $state('');
	let initialSignatureMode = $state<SignatureMode>('rich');
	let initialSignatureEnabled = $state(true);
	let initialSignatureAppendOnReply = $state(true);
	let signatureHydratedFor = $state<string | null>(null);
	let signatureHydratedRev = $state<string>('');

	const signatureLocked = $derived(
		signatures.locked || (signatures.getForAddress(sigForAddressId)?.sealed ?? false)
	);

	$effect(() => {
		if (!sigForAddressId) {
			initialSignatureBodyHtml = '';
			initialSignatureSource = '';
			initialSignatureMode = 'rich';
			initialSignatureEnabled = true;
			initialSignatureAppendOnReply = true;
			signatureBodyHtml = '';
			signatureSource = '';
			signatureMode = 'rich';
			signatureEnabled = true;
			signatureAppendOnReply = true;
			signatureDirty = false;
			signatureHydratedFor = null;
			signatureHydratedRev = '';
			return;
		}
		const existing = signatures.getForAddress(sigForAddressId);
		const rev = existing?.updatedAt ?? '';
		const addressChanged = signatureHydratedFor !== sigForAddressId;
		if (!addressChanged && (signatureDirty || rev === signatureHydratedRev)) return;
		signatureHydratedFor = sigForAddressId;
		signatureHydratedRev = rev;
		const doc = existing?.doc;
		const html = doc?.bodyHtml ?? '';
		const src = doc?.source ?? html;
		const docMode = doc?.mode ?? 'rich';
		const enabled = existing?.enabled ?? true;
		const append = existing?.appendOnReply ?? true;
		initialSignatureBodyHtml = html;
		initialSignatureSource = src;
		initialSignatureMode = docMode;
		initialSignatureEnabled = enabled;
		initialSignatureAppendOnReply = append;
		signatureBodyHtml = html;
		signatureSource = src;
		signatureMode = docMode;
		signatureEnabled = enabled;
		signatureAppendOnReply = append;
	});

	const ownIdentities = $derived(addresses.personal);

	const replyOptions = $derived([
		{ id: SAME_AS_SENDING_VALUE, label: m.settings_profile_reply_same() },
		...replyChoices(ownIdentities, defaultReplyAddressId).map((a) => ({
			id: a.id,
			label: identityLabel(a.name, a.email)
		}))
	]);

	const sendingAddress = $derived(ownIdentities.find((a) => a.isPrimary) ?? null);
	const addressesHref = $derived(`/u/${page.params.slot ?? '0'}/settings/addresses`);

	const signatureOptions = $derived(
		identities.map((a) => ({ id: a.id, label: identityLabel(a.name, a.email) }))
	);

	const replyValueLabel = $derived(
		replyOptions.find((o) => o.id === defaultReplyAddressId)?.label ?? m.settings_profile_reply_same()
	);

	function identityLabel(name: string | null | undefined, addr: string): string {
		if (name && name.trim()) return `${name.trim()} <${addr}>`;
		return addr;
	}

	$effect(() => {
		dirty = defaultReplyDirty || signatureDirty;
	});

	async function flushSave(): Promise<void> {
		if (defaultReplyDirty) {
			const same = defaultReplyAddressId === SAME_AS_SENDING_VALUE;
			const updated = await updateMe(
				same ? { clearDefaultReply: true, defaultReplyAddressId: null } : { defaultReplyAddressId }
			);
			auth.applyMe(updated);
			initialDefaultReplyAddressId = updated.defaultReplyAddressId ?? SAME_AS_SENDING_VALUE;
		}
		if (signatureDirty && sigForAddressId) {
			if (signatureLocked) throw new Error(m.settings_profile_signature_locked_save());
			if (signatureBodyHtml.trim()) {
				const hostedResult = await hostSignatureImages(sigForAddressId, signatureBodyHtml);
				if (hostedResult.html !== signatureBodyHtml) {
					signatureBodyHtml = hostedResult.html;
					if (signatureMode === 'html') signatureSource = hostedResult.html;
				}
			}
			if (!signatureBodyHtml.trim() && signatures.getForAddress(sigForAddressId)) {
				await signatures.remove(sigForAddressId);
			} else if (signatureBodyHtml.trim()) {
				await signatures.save(
					sigForAddressId,
					{
						v: 1,
						mode: signatureMode,
						source: signatureSource,
						bodyHtml: signatureBodyHtml,
						images: collectSignatureImages(signatureBodyHtml)
					},
					{ enabled: signatureEnabled, appendOnReply: signatureAppendOnReply }
				);
			}
			initialSignatureBodyHtml = signatureBodyHtml;
			initialSignatureSource = signatureSource;
			initialSignatureMode = signatureMode;
			initialSignatureEnabled = signatureEnabled;
			initialSignatureAppendOnReply = signatureAppendOnReply;
			signatureDirty = false;
		}
	}

	$effect(() => {
		save = flushSave;
	});

	async function onReplyChange(label: string) {
		const option = replyOptions.find((o) => o.label === label);
		if (!option) return;
		defaultReplyAddressId = option.id;
		onEdit?.();
	}

	function collectSignatureImages(html: string): SignatureDocImage[] {
		if (!html || typeof DOMParser === 'undefined') return [];
		const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
		const keys = new Set<string>();
		for (const img of doc.querySelectorAll('img[data-thelemail-sig-image]')) {
			const key = img.getAttribute('data-thelemail-sig-image');
			if (key) keys.add(key);
		}
		return [...keys].map((objectKey) => ({ objectKey, contentType: 'application/octet-stream' }));
	}

	function recomputeSignatureDirty() {
		signatureDirty =
			signatureBodyHtml !== initialSignatureBodyHtml ||
			signatureSource !== initialSignatureSource ||
			signatureMode !== initialSignatureMode ||
			signatureEnabled !== initialSignatureEnabled ||
			signatureAppendOnReply !== initialSignatureAppendOnReply;
		if (signatureDirty) onEdit?.();
	}

	function onSignatureChange(payload: {
		mode: SignatureMode;
		source: string;
		bodyHtml: string;
	}) {
		const body = hasRenderableHtml(payload.bodyHtml) ? payload.bodyHtml : '';
		signatureMode = payload.mode;
		signatureSource = payload.mode === 'rich' && !body ? '' : payload.source;
		signatureBodyHtml = body;
		recomputeSignatureDirty();
	}
</script>

<Card title={m.settings_sending_identity_title()}>
	<Row id="sending-identity" t={m.settings_profile_sending_identity()} d={m.settings_profile_sending_identity_desc()}>
		{#if !addresses.loaded}
			<span class="pf-wait" aria-hidden="true"></span>
		{:else if sendingAddress}
			<span class="pf-sending">
				<span class="pf-sending-addr">{identityLabel(sendingAddress.name, sendingAddress.email)}</span>
				<a class="pf-sending-link" href={addressesHref}>{m.settings_profile_sending_identity_change()}</a>
			</span>
		{:else}
			<span class="muted">{m.settings_profile_sending_identity_empty()}</span>
		{/if}
	</Row>
	<Row id="reply-address" t={m.settings_profile_reply_address()} d={m.settings_profile_reply_address_desc()}>
		<Select
			value={replyValueLabel}
			options={replyOptions.map((o) => o.label)}
			onChange={onReplyChange}
		/>
	</Row>
</Card>

{#snippet bold(t: string)}<b>{t}</b>{/snippet}

<Card id="signature" title={m.settings_profile_signature()}>
	{#snippet right()}
		<span class="sig-picker">
			<span class="sig-picker-lbl">{m.settings_profile_signature_for()}</span>
			{#if signatureOptions.length > 0}
				<Select
					narrow
					value={sigIdentity ? identityLabel(sigIdentity.name, sigIdentity.email) : ''}
					options={signatureOptions.map((o) => o.label)}
					onChange={(label) => {
						const opt = signatureOptions.find((o) => o.label === label);
						if (opt) sigForAddressId = opt.id;
					}}
					ariaLabel={m.settings_profile_signature_identity()}
				/>
			{/if}
		</span>
	{/snippet}
	<div class="sig-wrap">
		{#if !addresses.loaded || !signatures.loaded}
			<LoadState kind="loading" label={m.common_loading()} />
		{:else if sigIdentity}
			<div class="sig-idnote">
				<Icon icon="profile" size={13} /><span><Rich
					text={m.settings_profile_signature_editing({ name: sigIdentity.name || sigIdentity.email })}
					tags={{ b: bold }}
				/></span>
				{#if sigIdentity.shared}<Badge tone="brand">{m.settings_profile_shared()}</Badge>{/if}
			</div>
			<SignatureEditor
				addressId={sigIdentity.id}
				name={sigIdentity.shared ? sigIdentity.name : sigIdentity.name || auth.fullName}
				email={sigIdentity.email}
				mode={signatureMode}
				source={signatureSource}
				bodyHtml={signatureBodyHtml}
				locked={signatureLocked}
				onChange={onSignatureChange}
			/>
			<div class="sig-hint">
				{#if sigIdentity.shared}
					<Icon icon="info" size={13} /><span><Rich
						text={m.settings_profile_signature_hint_shared({ email: sigIdentity.email })}
						tags={{ b: bold }}
					/></span>
				{:else}
					<Icon icon="info" size={13} /><span><Rich
						text={m.settings_profile_signature_hint({ email: sigIdentity.email })}
						tags={{ b: bold }}
					/></span>
				{/if}
			</div>
			<Row
				t={m.settings_profile_signature_default()}
				d={m.settings_profile_signature_default_desc()}
			>
				{#snippet children(row)}
					<Switch
						bind:checked={
							() => signatureEnabled,
							(v) => {
								signatureEnabled = v;
								recomputeSignatureDirty();
							}
						}
						disabled={signatureLocked}
						aria-labelledby={row.labelId}
						aria-describedby={row.descId}
					/>
				{/snippet}
			</Row>
			<Row
				t={m.settings_profile_signature_replies()}
				d={m.settings_profile_signature_replies_desc()}
			>
				{#snippet children(row)}
					<Switch
						bind:checked={
							() => signatureAppendOnReply,
							(v) => {
								signatureAppendOnReply = v;
								recomputeSignatureDirty();
							}
						}
						disabled={signatureLocked || !signatureEnabled}
						aria-labelledby={row.labelId}
						aria-describedby={row.descId}
					/>
				{/snippet}
			</Row>
		{:else}
			<div class="muted">{m.settings_profile_signature_empty()}</div>
		{/if}
	</div>
</Card>

<style>
	.muted {
		color: var(--fg-muted);
	}
	.pf-sending {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: flex-end;
		gap: 4px 14px;
		font-size: 13px;
	}
	.pf-sending-addr {
		color: var(--fg-strong);
		overflow-wrap: anywhere;
	}
	.pf-sending-link {
		color: var(--accent-foreground);
		font-weight: 600;
		white-space: nowrap;
		text-decoration: underline;
		text-underline-offset: 3px;
		text-decoration-thickness: 1px;
	}
	.pf-wait {
		display: inline-block;
		width: 180px;
		height: 12px;
		border-radius: var(--radius-xs);
		background: color-mix(in oklab, var(--fg-strong) 8%, transparent);
	}
</style>
