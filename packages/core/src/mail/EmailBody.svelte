<script lang="ts">
	import { m } from '$paraglide/messages.js';
	import { theme } from '$core/stores/theme.svelte';
	import { platform } from '$platform';

	interface Props {
		srcDoc: string;
		onFit?: () => void;
	}

	let { srcDoc, onFit }: Props = $props();
	let frame: HTMLIFrameElement | undefined = $state();
	let observer: ResizeObserver | null = null;
	let refit = 0;
	let paper = $state(false);
	let fittedWidth = -1;
	let shownDoc: Document | null = null;

	function fitWidth(d: Document) {
		if (!frame || !paper) return;
		const avail = frame.clientWidth;
		if (avail === fittedWidth || avail === 0) return;
		const root = d.documentElement;
		root.style.zoom = '';
		const natural = root.scrollWidth;
		root.style.zoom = natural > avail + 1 ? String(avail / natural) : '';
		fittedWidth = avail;
	}

	const writeFrameDoc = platform.writeFrameDoc === true;

	function applyTheme() {
		if (!frame) return;
		try {
			frame.contentDocument?.documentElement?.setAttribute('data-theme', theme.resolved);
		} catch {
			return;
		}
	}

	function fit() {
		if (!frame) return;
		try {
			const d = frame.contentDocument;
			if (!d) return;
			fitWidth(d);
			const root = d.documentElement;
			const rendered = Math.ceil(root.getBoundingClientRect().height);
			const next = Math.max(60, root.scrollHeight, d.body?.scrollHeight ?? 0, rendered) + 'px';
			if (frame.style.height !== next) frame.style.height = next;
			frame.dataset.fitted = '1';
			onFit?.();
		} catch {
		}
	}

	$effect(() => {
		void theme.resolved;
		applyTheme();
	});

	function interceptLinks(doc: Document) {
		if (!platform.interceptFrameLinks) return;
		doc.addEventListener(
			'click',
			(ev) => {
				const target = ev.target as Element | null;
				const anchor = target?.closest?.('a[href]');
				if (!anchor) return;
				ev.preventDefault();
				const href = anchor.getAttribute('href');
				if (href) platform.openExternal(href);
			},
			true
		);
	}

	function watch(doc: Document) {
		observer?.disconnect();
		observer = null;
		if (!doc.body || typeof ResizeObserver === 'undefined') return;
		observer = new ResizeObserver(() => {
			cancelAnimationFrame(refit);
			refit = requestAnimationFrame(fit);
		});
		observer.observe(doc.body);
	}

	function ready() {
		const doc = frame?.contentDocument;
		if (!doc) return;
		if (doc === shownDoc) {
			fit();
			return;
		}
		shownDoc = doc;
		paper = doc.documentElement.classList.contains('designed');
		fittedWidth = -1;
		applyTheme();
		fit();
		interceptLinks(doc);
		watch(doc);
	}

	$effect(() => () => {
		cancelAnimationFrame(refit);
		observer?.disconnect();
		observer = null;
	});

	$effect(() => {
		if (writeFrameDoc || !frame) return;
		const el = frame;
		let poll = requestAnimationFrame(function check() {
			const doc = el.contentDocument;
			if (doc?.URL === 'about:srcdoc' && doc.readyState !== 'loading') ready();
			else poll = requestAnimationFrame(check);
		});
		return () => cancelAnimationFrame(poll);
	});

	$effect(() => {
		if (!writeFrameDoc || !frame) return;
		const doc = frame.contentDocument;
		if (!doc) return;
		doc.open();
		doc.write(srcDoc);
		doc.close();
		shownDoc = null;
		ready();
		const view = doc.defaultView;
		view?.addEventListener('load', fit);
		return () => view?.removeEventListener('load', fit);
	});
</script>

{#key srcDoc}
	<iframe
		bind:this={frame}
		class="email-frame"
		class:paper
		title={m.mail_body_frame_title()}
		sandbox={platform.interceptFrameLinks
			? 'allow-same-origin'
			: 'allow-same-origin allow-popups allow-popups-to-escape-sandbox'}
		srcdoc={writeFrameDoc ? undefined : srcDoc}
		onload={writeFrameDoc ? fit : ready}
	></iframe>
{/key}
