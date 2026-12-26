<script lang="ts">
	import { Checkbox } from '$core/components/ui/checkbox';
	import { m } from '$paraglide/messages.js';
	import { faShieldExclamation } from '@fortawesome/pro-regular-svg-icons';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import { Segmented } from '$core/components/ui/segmented';
	import { submitReport, type ReportOutcome } from './report';
	import type { MessageReportKind } from '$core/api/types';
	import { auth } from '$core/stores/auth.svelte';
	import { accountSettings } from '$core/stores/accountSettings.svelte';

	interface Props {
		messageId: string;
		subject?: string;
		senderAddress?: string;
		onClose: () => void;
		onReported: (kind: MessageReportKind, outcome: ReportOutcome) => void;
	}

	let { messageId, subject = '', senderAddress = '', onClose, onReported }: Props = $props();

	const KINDS: { id: MessageReportKind; label: () => string; hint: () => string }[] = [
		{
			id: 'phishing',
			label: () => m.mail_report_kind_phishing(),
			hint: () => m.mail_report_kind_phishing_hint()
		},
		{ id: 'spam', label: () => m.mail_report_kind_spam(), hint: () => m.mail_report_kind_spam_hint() }
	];

	let kind = $state<MessageReportKind>('phishing');
	let includeHeaders = $state(accountSettings.privacy.shareSpamHeaders === true);
	let busy = $state(false);
	let error = $state<string | null>(null);

	const hint = $derived(KINDS.find((k) => k.id === kind)?.hint() ?? '');

	async function confirm() {
		const accountId = auth.accountId;
		if (!accountId) {
			error = m.mail_report_unlock_required();
			return;
		}
		busy = true;
		error = null;
		try {
			const outcome = await submitReport(accountId, messageId, {
				kind,
				includeHeaders,
				senderAddress: includeHeaders ? senderAddress : undefined
			});
			onReported(kind, outcome);
			onClose();
		} catch (e) {
			error = e instanceof Error && e.message ? e.message : m.mail_report_failed();
		} finally {
			busy = false;
		}
	}
</script>

<ConfirmDialog
	icon={faShieldExclamation}
	title={m.mail_report_title()}
	sub={subject}
	tone="danger"
	confirmLabel={m.mail_report_confirm()}
	{busy}
	{error}
	onConfirm={() => void confirm()}
	{onClose}
>
	{#snippet body()}
		<p class="dialog-p">{m.mail_report_body()}</p>

		<Segmented
			size="md"
			block
			aria-label={m.mail_report_reason_aria()}
			disabled={busy}
			bind:value={kind}
			options={KINDS.map((k) => ({ value: k.id, label: k.label() }))}
		/>
		<p class="dialog-hint">{hint}</p>

		<label class="dialog-check">
			<Checkbox bind:checked={includeHeaders} disabled={busy} />
			<span>
				<span class="dialog-check-t">{m.mail_report_include_headers()}</span>
				<span class="dialog-check-d">
					{senderAddress
						? m.mail_report_include_headers_detail_sender({ sender: senderAddress })
						: m.mail_report_include_headers_detail()}
				</span>
			</span>
		</label>
	{/snippet}
</ConfirmDialog>
