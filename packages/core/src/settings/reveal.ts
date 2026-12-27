const FALLBACK_AFTER = 400;
const SETTLED_AFTER = 1500;
const CONTROLS =
	':is(input:not([type="hidden"], [type="file"]), select, textarea, button, a[href]):not([tabindex="-1"], :disabled)';

export function reveal(root: HTMLElement, id: string, fallback?: string): () => void {
	let shown: HTMLElement | null = null;

	const show = (el: HTMLElement | null) => {
		if (!el || shown) return;
		shown = el;
		el.scrollIntoView({ block: 'center' });
		el.classList.add('arrive');
		const control = el.querySelector<HTMLElement>(CONTROLS);
		if (!control) el.tabIndex = -1;
		(control ?? el).focus({ preventScroll: true });
	};
	const find = (target: string) => root.querySelector<HTMLElement>(`#${CSS.escape(target)}`);

	const watcher = new MutationObserver(() => show(find(id)));
	const settle = new ResizeObserver(() => shown?.scrollIntoView({ block: 'center' }));
	const stop = () => {
		clearTimeout(fallbackTimer);
		clearTimeout(settledTimer);
		watcher.disconnect();
		settle.disconnect();
		shown?.classList.remove('arrive');
		for (const type of ['wheel', 'pointerdown', 'keydown'] as const) root.removeEventListener(type, stop);
	};
	const fallbackTimer = setTimeout(() => fallback && show(find(fallback)), FALLBACK_AFTER);
	const settledTimer = setTimeout(() => {
		watcher.disconnect();
		settle.disconnect();
	}, SETTLED_AFTER);

	for (const type of ['wheel', 'pointerdown', 'keydown'] as const) root.addEventListener(type, stop, { passive: true });
	watcher.observe(root, { childList: true, subtree: true });
	if (root.firstElementChild) settle.observe(root.firstElementChild);
	show(find(id));
	return stop;
}
