import { onNavigate } from '$app/navigation';
import { tick } from 'svelte';
import { prefersReducedMotion } from 'svelte/motion';

const FLOW = '/(auth)';

let running: ViewTransition | null = null;

const leadText = () => document.querySelector('.auth-lead')?.textContent ?? null;

function arrive(): void {
	if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
	const step = document.querySelector('.auth-step');
	if (step && !step.contains(document.activeElement)) {
		step.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
	}
}

export function advance(update: () => unknown): void {
	const before = leadText();
	if (before === null || prefersReducedMotion.current || !document.startViewTransition) {
		void Promise.resolve(update()).then(tick).then(arrive);
		return;
	}
	const root = document.documentElement;
	root.dataset.authStep = 'leaving';
	const transition = document.startViewTransition(async () => {
		await update();
		await tick();
		root.dataset.authStep = leadText() === before ? 'continuing' : 'entering';
		arrive();
	});
	running = transition;
	transition.ready.catch(() => undefined);
	void transition.finished.finally(() => {
		if (running !== transition) return;
		running = null;
		delete root.dataset.authStep;
	});
}

function inFlow(target: { route: { id: string | null } } | null): boolean {
	return target?.route.id?.startsWith(FLOW) ?? false;
}

export function advanceOnNavigate(): void {
	onNavigate((navigation) => {
		if (!inFlow(navigation.from) || !inFlow(navigation.to)) return;
		return new Promise<void>((resolve) => {
			advance(() => {
				resolve();
				return navigation.complete.catch(() => undefined);
			});
		});
	});
}
