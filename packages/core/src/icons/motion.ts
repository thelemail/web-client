export const timings = Object.freeze({
	inbox: 440,
	starred: 360,
	sent: 420,
	drafts: 450,
	archive: 440,
	snoozed: 460,
	scheduled: 430,
	spam: 340,
	trash: 380,
	folder: 400,
	label: 360,
	compose: 470,
	more: 220
});
export type MotionIconName = keyof typeof timings;

export function hasMotion(name: string): name is MotionIconName {
	return Object.hasOwn(timings, name);
}
export interface Stroke {
	d: string;
	width: number;
	ink: number;
	opacity: number;
	trace?: number;
}

export interface Gesture {
	ms: number;
	draw: (t: number) => Stroke[];
}

const limit = (x: number) => Math.min(1, Math.max(0, x));
export const ramp = (t: number, a = 0, b = 1) => {
	const x = limit((t - a) / (b - a));
	return x * x * (3 - 2 * x);
};
export const lift = (t: number, start: number, peak: number, end: number) => ramp(t, start, peak) - ramp(t, peak, end);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const number = /-?(?:\d*\.)?\d+(?:e[+-]?\d+)?/gi;
export const round = (v: number) => Math.round(v * 10000) / 10000;
export function interpolate(a: string, b: string, t: number) {
	if (t <= 0 || a === b) return a;
	if (t >= 1) return b;
	const nums = b.match(number) ?? [];
	let index = 0;
	return a.replace(number, (v) => String(round(lerp(+v, +nums[index++], t))));
}

export function line(d: string, width = 1.85, ink = 0, opacity = 1): Stroke {
	return { d, width, ink, opacity };
}
export function disk(x: number, y: number, r: number, opacity = 1) {
	const d =
		'M' + (x - r) + ' ' + y + 'a' + r + ' ' + r + ' 0 1 1 ' + 2 * r + ' 0a' + r + ' ' + r + ' 0 1 1 ' + -2 * r + ' 0Z';
	return line(d, 0, 1, opacity);
}
export const drawings: Record<MotionIconName, (t: number) => Stroke[]> = {
	inbox(t) {
		const open = ramp(t, 0, 0.49),
			rise = ramp(t, 0.42, 0.9),
			settle = lift(t, 0.55, 0.81, 1);
		const y = lerp(5.825, 8.925, open),
			bottom = lerp(19.3, 21.15, open);
		const edge =
			'M3.125 ' +
			y +
			'Q2 ' +
			(y + 1.125) +
			' 2 ' +
			(y + 3.375) +
			'V' +
			(bottom - 4.5) +
			'Q2 ' +
			bottom +
			' 6.5 ' +
			bottom +
			'H17.5Q22 ' +
			bottom +
			' 22 ' +
			(bottom - 4.5) +
			'V' +
			(y + 3.375) +
			'Q22 ' +
			(y + 1.125) +
			' 20.875 ' +
			y;
		const pocket = interpolate(
			'M3.2 6.6L9.1 11.6Q12 14.1 14.9 11.6L18.6 8.5',
			'M3.125 8.925L9.1 13.6Q12 16.4 14.9 13.6L20.875 8.925',
			open
		);

		const closed =
			'M3.125 5.825Q4.25 4.7 6.5 4.7L8.7 4.7Q10.35 4.7 12 4.7H12Q13.65 4.7 15.3 4.7L17.5 4.7Q19.75 4.7 20.875 5.825';
		const lifted =
			'M3.125 8.925Q4.25 8.05 5.4 7.15L9.4 4.1Q10.7 3.1 12 3.1H12Q13.3 3.1 14.6 4.1L18.6 7.15Q19.75 8.05 20.875 8.925';
		const top = 2.95 - 0.52 * settle;
		const paper =
			'M3.125 ' +
			y +
			'Q4.25 8.05 5.4 7.15L5.4 5.95Q5.4 ' +
			top +
			' 8.4 ' +
			top +
			'H15.6Q18.6 ' +
			top +
			' 18.6 5.95L18.6 7.15Q19.75 8.05 20.875 ' +
			y;
		const crown = interpolate(interpolate(closed, lifted, open), paper, rise);

		const left = lerp(8.46, 10.705, open),
			right = lerp(8.5, 10.705, open);
		const reveal = ramp(t, 0.47, 0.68);
		const sides = 'M5.4 ' + left + 'V' + lerp(left, 7.15, reveal) + 'M18.6 ' + right + 'V' + lerp(right, 7.15, reveal);
		const ink = ramp(t, 0.47, 0.82);
		const front = edge + interpolate('L14.9 11.6Q12 14.1 9.1 11.6Z', 'L14.9 13.6Q12 16.4 9.1 13.6Z', open);
		return [
			line(front, 0, 0.15 * open),
			line(edge),
			line(pocket),
			line(crown),
			line(sides, 1.85, 0, ramp(t, 0.48, 0.6)),
			line('M9.6 ' + (11.15 + 1.7 * open - 5.35 * ink - 0.52 * settle) + 'h4.8', 1.72, 0, ink)
		];
	},
	starred(t) {
		const rest =
			'M12 2.7C13.1 2.7 13.9 7.3 15.4 8.3C16.9 9.3 21.6 8.9 21.8 10C22.1 11.1 18 13.2 17.45 15C17 16.65 18.9 20.6 17.85 21.1C16.65 21.7 13.8 18.65 12 18.65C10.2 18.65 7.35 21.7 6.15 21.1C5.1 20.6 7 16.65 6.55 15C6 13.2 1.9 11.1 2.2 10C2.4 8.9 7.1 9.3 8.6 8.3C10.1 7.3 10.9 2.7 12 2.7Z';
		const on =
			'M12 1.6C14 1.6 14.5 6.1 16.1 7.4C17.6 8.5 22.2 7.3 22.8 9.5C23.4 11.5 19 13.8 18.5 15.1C18 16.9 20.2 20.9 18.3 22C16.5 23 13.5 19.8 12 19.8C10.5 19.8 7.5 23 5.7 22C3.8 20.9 6 16.9 5.5 15.1C5 13.8 .6 11.5 1.2 9.5C1.8 7.3 6.4 8.5 7.9 7.4C9.5 6.1 10 1.6 12 1.6Z';
		const bloom = ramp(t, 0.15, 0.78),
			core = ramp(t, 0.12, 0.76);
		const scale = 1 - 0.145 * lift(t, 0, 0.23, 0.62) + 0.046 * lift(t, 0.33, 0.68, 1);
		let i = 0;
		const edge = interpolate(rest, on, bloom).replace(number, (n) => {
			const c = i++ % 2 ? 12.4 : 12;
			return String(round(c + (+n - c) * scale));
		});
		let k = 0;
		const hole = edge.replace(number, (n) => {
			const c = k++ % 2 ? 12.4 : 12;
			return String(round(c + (+n - c) * (1 - core)));
		});
		return [line(edge + hole, 1.75 * (1 - bloom), 1)];
	},
	sent(t) {
		const fold = lift(t, 0, 0.27, 0.68),
			flight = lift(t, 0.24, 0.63, 1),
			open = ramp(t, 0.22, 0.85);
		const paper =
			'M3.3 9.4C.8 10.6 3.1 11.9 6.4 12.7L10.5 13.7L11.8 18.5C12.8 22.1 14.4 22.6 15.7 19.2C18 13.7 20.8 6.6 21.2 3.1C17.9 3.1 8.5 7.1 3.3 9.4Z';
		let body = interpolate(
			paper,
			'M2.9 11.4C1 12.55 3 13.05 6.5 14.1L9.6 15.2L10.55 18.85C11.3 22.4 12.65 22.2 14.1 19.65C16.4 14.1 19.6 7.4 20.7 3.3C17.5 4.1 7.7 9 2.9 11.4Z',
			fold
		);
		body = interpolate(
			body,
			'M4.6 7.9C2 9.1 3.5 10 6.8 11L12.1 12L13.5 17.3C14.3 20.4 15.5 21 16.7 17.8C18.8 12.6 21.7 5.5 22.65 1.42C18.85 1.7 9.3 5.7 4.6 7.9Z',
			flight
		);
		let crease = interpolate('M10.5 13.7Q12.45 11 15.5 9', 'M9.6 15.2Q10.5 13 13 11.7', fold);
		crease = interpolate(crease, 'M12.1 12Q15 9 20 4.15', flight);
		crease = interpolate(crease, 'M10.5 13.7Q14 10 18.3 6.5', ramp(t, 0.66, 1));
		return [line(body, 1.85, 0.16 * open), line(crease)];
	},
	drafts(t) {
		const fold = lift(t, 0.02, 0.37, 0.9),
			writing = ramp(t, 0.24, 0.94);
		const page = interpolate(
			'M18.8 13.1V17Q18.8 21.4 14.4 21.4H9Q4.6 21.4 4.6 17V7Q4.6 2.6 9 2.6H12C15.2 2.6 19.5 7 19.5 9.5H16.3Q12.7 9.5 12.7 6V3.1',
			'M19.2 15V17Q19.2 21.4 14.4 21.4H9Q4.6 21.4 4.6 17V7Q4.6 2.6 9 2.6H10C14.7 2.6 19.5 7.7 19.5 11.4H14.6Q10.4 11.4 10.4 7V3.1',
			fold
		);
		const first = 14.5 - 2.9 * lift(t, 0, 0.18, 0.59);
		const second = 12 - 2.1 * lift(t, 0.06, 0.33, 0.6) + 3.6 * writing;
		return [line(page, 1.82, 0.12 * writing), line('M8.8 13.7H' + first + 'M8.8 17.2H' + second, 1.82)];
	},
	archive(t) {
		const rise = lift(t, 0, 0.38, 0.9),
			drop = lift(t, 0.37, 0.75, 1),
			end = ramp(t, 0.28, 0.84);
		const box = interpolate(
			'M4.4 9.4L5 16Q5.25 20.6 10 20.6H14Q18.75 20.6 19 16L19.6 9.4',
			'M3.9 10.7L5 16.7Q5.25 21.7 10 21.7H14Q18.75 21.7 19 16.7L20.1 10.7',
			0.63 * rise + 0.72 * drop
		);
		const lid = interpolate(
			'M5 4H19A2.7 2.7 0 0 1 19 9.4H5A2.7 2.7 0 0 1 5 4Z',
			'M5 1.25H19A2.7 2.7 0 0 1 19 6.65H5A2.7 2.7 0 0 1 5 1.25Z',
			rise
		);
		const handle = interpolate('M9.6 13Q12 14.7 14.4 13', 'M8.9 14.8Q12 16.4 15.1 14.8', end);
		const edge = interpolate('M6 6Q12 6 18 6', 'M6 13.3Q12 13.3 18 13.3', ramp(t, 0.15, 0.75));
		return [
			line(box + 'Z', 0, 0.19 * end),
			line(box),
			line(edge, 1.5, 0, lift(t, 0.15, 0.44, 0.67)),
			line(lid, 1.85, 0.09 * end),
			line(handle)
		];
	},
	snoozed(t) {
		const reach = ramp(t, 0.02, 0.8),
			rest = ramp(t, 0.76, 1);
		const angle = (Math.PI / 180) * (105 * reach - 15 * rest);
		const arm = (r: number) => [11.8 + Math.sin(angle) * r, 12 - Math.cos(angle) * r].join(' ');
		const pivot =
			'M' +
			arm(9.2) +
			'L' +
			arm(1.5) +
			'Q11.8 12 ' +
			(13 - 1.6 * reach) +
			' ' +
			(12.8 + 0.7 * reach) +
			'L' +
			(16 - 5.7 * reach) +
			' ' +
			(14.5 + 2.35 * reach);
		const edge = interpolate('M6.5 4.6A9.2 9.2 0 1 0 11.8 2.8', 'M11.5 2.8A9.2 9.2 0 1 0 12.1 2.8', ramp(t, 0, 0.56));
		return [line(edge, 1.95, 0.13 * reach), line(pivot, 1.95)];
	},
	scheduled(t) {
		const flip = lift(t, 0, 0.4, 0.92),
			day = ramp(t, 0.19, 0.85),
			finish = ramp(t, 0.08, 0.92);
		const page = 'M7.4 5H16.6Q21.2 5 21.2 9.6V16.3Q21.2 21 16.5 21H7.5Q2.8 21 2.8 16.3V9.6Q2.8 5 7.4 5Z';
		const pins = interpolate('M7.9 2.5V7.5M16.1 2.5V7.5', 'M7.9 1.65V6.35M16.1 1.65V6.35', flip);
		const rule = 'M3 11Q' + (9 + 2 * day) + ' ' + (11 + 4.4 * flip) + ' ' + (15 + 5 * day) + ' 11';
		return [
			line(page, 1.85, 0.115 * day),
			line(pins),
			line(rule),
			disk(
				8 + 7.7 * day,
				15.9 + 1.12 * lift(t, 0.1, 0.4, 0.7) - 0.36 * lift(t, 0.58, 0.77, 0.94),
				1.65 + 0.35 * finish - 0.47 * flip
			)
		];
	},
	spam(t) {
		const guard = ramp(t, 0.04, 0.69),
			pinch = lift(t, 0, 0.21, 0.56),
			settle = lift(t, 0.34, 0.65, 1);
		const shield = interpolate(
			'M12 2.7Q15.7 5.2 20.5 5.7C20.8 13.7 18.9 18.1 12 21.6C5.1 18.1 3.2 13.7 3.5 5.7Q8.3 5.2 12 2.7Z',
			'M12 1.8Q15.7 4.7 21.45 5C21.7 13.9 18.9 18.4 12 22.2C5.1 18.4 2.3 13.9 2.55 5Q8.3 4.7 12 1.8Z',
			0.8 * guard + 0.2 * settle
		);
		const start = 8.45 + 2.6 * pinch - 0.6 * guard;
		return [
			line(shield, 1.85, 0.165 * guard),
			line('M12 ' + start + 'V12.5', 1.85 + 0.22 * guard),
			disk(12, 16 - 0.95 * pinch, 1.15 + 0.15 * guard)
		];
	},
	trash(t) {
		const tilt = lift(t, 0.02, 0.48, 1),
			hold = ramp(t, 0.08, 0.8);
		const lid = interpolate(
			'M3 6.3Q12 5.55 21 6.3M8.7 5.95Q9 2.6 12 2.6Q15 2.6 15.3 5.95',
			'M2.65 8.25Q11.4 5.5 20.3 4.1M8.05 6.78Q7.6 3.45 10.55 2.76Q13.5 2.1 14.45 5.35',
			0.45 * hold + 0.55 * tilt
		);
		const bin = interpolate(
			'M5.2 6.4L6 17Q6.3 21.4 10.4 21.4H13.6Q17.7 21.4 18 17L18.45 10M10 10.6L10.4 16.8M14 10.6L13.6 16.8',
			'M5.2 8.4L5.65 17Q5.95 21.4 10.4 21.4H13.6Q18.05 21.4 18.35 17L18.85 8.4M9.8 11L10.1 17.1M14.2 11L13.9 17.1',
			hold
		);
		return [line('M' + bin.split('M')[1] + 'Z', 0, 0.14 * hold), line(bin), line(lid)];
	},
	folder(t) {
		const open = ramp(t, 0.02, 0.8),
			pull = lift(t, 0.1, 0.59, 1);
		const back = interpolate(
			'M6.1 20Q2.1 20 2.1 15.9V8Q2.1 4.1 6 4.1H8.2C11.3 4.1 10.9 7.1 14.05 7.1H17.9Q21.9 7.1 21.9 11.1V15.9',
			'M6.1 20Q1.65 20 1.65 15.9V7Q1.65 3.1 5.55 3.1H8.2C11.3 3.1 10.9 6.1 14.05 6.1H16Q19.1 6.1 19.1 9.25V10',
			open
		);
		const tab = interpolate('M2.5 10.5H8.1Q11.2 10.5 12.4 8', 'M2.1 14.4H3.5Q5.4 10 8.45 10', open);
		const front =
			'M3.3 18.55L5.15 12.3Q5.85 10 8.45 10H19.7Q' +
			(22.8 + 0.65 * pull) +
			' 10 22.1 13L20.95 17.1Q20.2 20 17.8 20H6.1Q4.1 20 3.3 18.55Z';
		const rim = interpolate('M21.9 15.9Q21.9 20 17.9 20H6.1', 'M21.8 15.8Q21.8 20 17.9 20H6.1', open);
		return [
			line(back),
			line(rim, 1.85, 0, 1 - ramp(t, 0.1, 0.32)),
			line(tab, 1.85, 0, 1 - ramp(t, 0.05, 0.42)),
			line(
				interpolate(
					'M2.1 16L2.1 12Q2.1 10.5 6 10.5H17.5Q21.9 10.5 21.9 13L21.9 16Q21.9 20 17.9 20H6.1Q2.1 20 2.1 16Z',
					front,
					open
				),
				1.85,
				0.21 * open,
				ramp(t, 0.04, 0.32)
			)
		];
	},
	label(t) {
		const tug = lift(t, 0, 0.36, 0.91),
			set = ramp(t, 0.18, 0.91);
		const tag = interpolate(
			'M3 8.3Q3 3 8.3 3H10.6Q12.9 3 14.3 4.4L20.1 10.2Q23 13.1 20.1 16L16 20.1Q13.1 23 10.2 20.1L4.4 14.3Q3 12.9 3 10.6Z',
			'M4.6 9Q4.6 4.6 9 4.6H11.4Q13.1 4.6 14.8 6.3L20 11.5Q22.7 14.2 20 16.9L16.9 20Q14.2 22.7 11.5 20L6.3 14.8Q4.6 13.1 4.6 11.4Z',
			0.77 * set + 0.23 * tug
		);
		const x = 8.35 + 1.23 * set;
		const thread =
			'M' + x + ' ' + x + 'Q' + (4.4 - 2 * tug) + ' ' + (5.5 + 3 * tug) + ' ' + (x - 7.5 * set) + ' ' + (x - 7.5 * set);
		return [line(tag, 1.8, 0.14 * set), disk(x, x, 1.65 + 0.18 * set), line(thread, 1.55, 0, set)];
	},
	compose(t) {
		const down = ramp(t, 0, 0.25),
			write = ramp(t, 0.23, 0.7),
			clear = ramp(t, 0.64, 1);
		const body =
			'M3.1 20.35Q3.8 15.6 6.9 12.45L15.5 3.9C18.85 .6 23.3 5.1 20 8.4L11.35 16.95Q8.3 20.1 3.1 20.35ZM13.4 6.25Q16.6 7.1 17.85 10.2';
		const nib = interpolate(
			body,
			'M3.1 21Q4.1 15.9 6.3 12L11.5 4C14 0 19 3.35 16.5 7.35L10.9 16.6Q8.8 20.25 3.1 21ZM10.4 5.9Q13.4 6.4 15.4 9.1',
			down * (1 - clear)
		);
		const pen = interpolate(
			nib,
			'M12.5 21Q12.8 16.9 14.1 13L16 6C17.3 1.55 22.9 3.2 21.65 7.65L19.6 14.65Q18.7 18.3 12.5 21ZM15.6 7.85Q18.6 7.65 21.1 9.6',
			write * (1 - clear)
		);
		const lifted = interpolate(
			pen,
			'M6.5 16.65Q7.4 12.6 10.1 9.5L16.75 2.85C19.5 .35 23.45 4.65 20.25 7.65L13.9 13.95Q10.4 16.45 6.5 16.65ZM15.2 4.6Q17.9 5.3 18.55 9.4',
			lift(t, 0.66, 0.82, 1)
		);
		const trace = 'M' + (3.1 + 9.4 * ramp(t, 0.7, 0.98)) + ' 21H' + (3.1 + 9.4 * write);
		return [
			line(lifted),
			line('M12.5 21H21', 1.85, 0, 1 - lift(t, 0, 0.25, 0.87)),
			line(trace, 1.85, 0, down * (1 - ramp(t, 0.85, 1)))
		];
	},
	more(t) {
		const h = 3.7 * (1 - 2 * ramp(t));
		return [line('M4 ' + (12 - h) + 'L12 ' + (12 + h) + 'L20 ' + (12 - h), 1.8)];
	}
};
function blend(a: Stroke[], b: Stroke[], t: number) {
	return a.map((p, i) => ({
		d: interpolate(p.d, b[i].d, t),
		width: lerp(p.width, b[i].width, t),
		ink: lerp(p.ink, b[i].ink, t),
		opacity: lerp(p.opacity, b[i].opacity, t),
		trace: lerp(p.trace ?? 1, b[i].trace ?? 1, t)
	}));
}
const dash = ['pathLength', 'stroke-dasharray', 'stroke-dashoffset'];
function attributes(p: Stroke): Record<string, string | number> {
	const trace = p.trace ?? 1;
	return {
		d: p.d.replace(number, (v) => String(round(+v))),
		fill: p.ink ? 'currentColor' : 'none',
		'fill-opacity': round(p.ink),
		'fill-rule': 'evenodd',
		stroke: p.width ? 'currentColor' : 'none',
		'stroke-width': round(p.width),
		'stroke-linecap': 'round',
		'stroke-linejoin': 'round',
		opacity: round(p.opacity),
		...(trace < 1 && { pathLength: 1, 'stroke-dasharray': '1 1', 'stroke-dashoffset': round(1 - trace) })
	};
}
function draw(svg: SVGSVGElement, paths: Stroke[]) {
	const ns = 'http://www.w3.org/2000/svg';
	svg.setAttribute('viewBox', '0 0 24 24');
	while (svg.children.length > paths.length) svg.lastElementChild?.remove();
	for (let i = 0; i < paths.length; i++) {
		const node = svg.children[i] || svg.appendChild(document.createElementNS(ns, 'path'));
		const next = attributes(paths[i]);
		for (const key of dash) if (!(key in next)) node.removeAttribute(key);
		for (const [key, value] of Object.entries(next)) {
			if (node.getAttribute(key) !== String(value)) node.setAttribute(key, String(value));
		}
	}
}

export function bindIcon(svg: SVGSVGElement, source: MotionIconName | Gesture, initial = false) {
	const gesture = typeof source === 'string' ? { ms: timings[source], draw: drawings[source] } : source;
	const pose = (t: number) => gesture.draw(limit(t));
	const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
	let id = 0,
		active = initial,
		live = false,
		current: Stroke[];
	const render = (next: Stroke[]) => {
		current = next;
		draw(svg, next);
	};
	const stop = () => {
		cancelAnimationFrame(id);
		id = 0;
		live = false;
	};
	function seek(t: number) {
		stop();
		render(pose(t));
	}
	function set(on: boolean, { instant = false, rate = 1, replay = false } = {}) {
		if (on === active && !replay && !instant) return;
		const wasMoving = live;
		active = on;
		const target = on ? 1 : 0;
		stop();
		if (instant || mq?.matches || !(rate > 0)) return seek(target);
		const start = performance.now(),
			from = current,
			rest = pose(0);
		const duration = (on ? gesture.ms : 150) / rate;
		const tick = (now: number) => {
			const t = limit((now - start) / duration);
			if (!on) render(blend(from, rest, ramp(t)));
			else {
				const next = pose(t);
				render(wasMoving && t < 0.24 ? blend(from, next, ramp(t, 0, 0.24)) : next);
			}
			if (t < 1) id = requestAnimationFrame(tick);
			else {
				live = false;
				id = 0;
			}
		};
		live = true;
		id = requestAnimationFrame(tick);
	}
	const motionChange = () => seek(active ? 1 : 0);
	mq?.addEventListener('change', motionChange);
	motionChange();
	return {
		set,
		seek,
		destroy() {
			stop();
			mq?.removeEventListener('change', motionChange);
		}
	};
}
