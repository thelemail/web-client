class ClientUpdate {
	required = $state(false);

	mark(): void {
		this.required = true;
	}
}

export const clientUpdate = new ClientUpdate();

export function isClientUpdateRequired(err: unknown): boolean {
	if (!err || typeof err !== 'object') return false;
	const e = err as { status?: unknown; envelope?: { error?: { code?: unknown } } | null };
	return e.status === 426 && e.envelope?.error?.code === 'client_update_required';
}
