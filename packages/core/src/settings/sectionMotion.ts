import { liaison, type IconName } from '$core/icons/liaison';
import {
	disk,
	drawings,
	interpolate,
	lift,
	line,
	number,
	ramp,
	round,
	type Gesture,
	type Stroke
} from '$core/icons/motion';

const paths = (icon: IconName) => (liaison[icon][0][0].match(/M[^M]*/g) ?? []).map((d) => d.trim());
const parts = {
	data: paths('transfer'),
	identity: paths('profile'),
	domains: paths('domain'),
	login: paths('secure'),
	privacy: paths('privacy'),
	billing: paths('billing'),
	style: paths('appearance'),
	region: paths('language'),
	notice: paths('notifications')
};
const shoulders = paths('account')[2];
const rays = paths('light').slice(1);
const [moon] = paths('dark');

const clamp = (t: number) => Math.min(1, Math.max(0, t));
const trace = (p: Stroke, t: number): Stroke => ({ ...p, trace: t, opacity: p.opacity * ramp(t, 0, 0.1) });
const shift = (d: string, x: number, y: number) => {
	let i = 0;
	return d.replace(number, (n) => String(round(+n + (i++ % 2 ? y : x))));
};

const draw = {
	read(t: number) {
		const rise = ramp(t, 0.04, 0.86), ease = lift(t, 0.43, 0.72, 1), open = ramp(t, 0, 0.65);
		const crest = 2.7 - 0.58 * ease;
		const upper = interpolate(
			'M2.4 10Q2.4 8.2 4.2 7L6 5.7192V5.7192Q6 5.7192 6 5.7192L9.4 3.3Q12 1.4 14.6 3.3L18 5.7192Q18 5.7192 18 5.7192V5.7192L19.8 7Q21.6 8.2 21.6 10',
			`M2.4 10Q2.4 8.2 4.2 7L6 5.72V4.6Q6 ${crest} 8.1 ${crest}L9.4 ${crest}Q12 ${crest} 14.6 ${crest}L15.9 ${crest}Q18 ${crest} 18 4.6V5.72L19.8 7Q21.6 8.2 21.6 10`,
			rise
		);
		const pocket = interpolate('M3.2 9L9.3 13Q12 14.9 14.7 13L18 10.8', 'M2.54 9.18L9.3 14.13Q12 16.03 14.7 14.13L21.46 9.18', open);
		const rim = 'V16.8Q21.6 21 17.4 21H6.6Q2.4 21 2.4 16.8V10';
		const y = 8.4 - 1.6 * rise - 0.48 * ease;
		return [line('M21.6 10' + rim + 'L9.3 ' + (13 + 1.13 * open) + 'Q12 ' + (14.9 + 1.13 * open) + ' 14.7 ' + (13 + 1.13 * open) + 'Z', 0, 0.17 * open),
		line(upper + rim, 1.8), line(pocket, 1.8),
		line('M6 5.72V' + (10.84 + 0.86 * open) + 'M18 5.72V' + (10.8 + 0.9 * open), 1.72, 0, ramp(t, 0.19, 0.62)),
		line('M8.8 ' + y + 'H15.2', 1.8), line('M8.8 ' + (y + 3.46) + 'h' + (4.35 * rise), 1.61, 0, ramp(t, 0.43, 0.83))];
	},
	write(t: number) {
		const [pen, tail, ink] = drawings.compose(t);
		pen.width = tail.width = 1.85 + 0.71 * ramp(t, 0.7, 1);
		return [pen, tail, ink];
	},
	index(t: number) {
		const sweep = lift(t, 0, 0.32, 0.72), focus = lift(t, 0.27, 0.68, 1), catchLight = ramp(t, 0.27, 0.9);
		const x = 10.3 - 1.29 * sweep + 1.75 * focus + 0.35 * catchLight, y = 10.25 + 1.35 * sweep - 0.59 * focus - 0.05 * catchLight;
		const r = 7.65 - 0.34 * sweep + 0.26 * focus + 0.15 * catchLight;
		const lens = 'M' + (x - r) + ' ' + y + 'a' + r + ' ' + r + ' 0 1 1 ' + (2 * r) + ' 0a' + r + ' ' + r + ' 0 1 1 ' + (-2 * r) + ' 0Z';
		const stem = 'M' + (x + 0.732 * r) + ' ' + (y + 0.686 * r) + 'Q' + (17.9 + 0.5 * focus) + ' ' + (19.7 - 1.6 * focus) + ' 21.25 21.4';
		const glint = 'M' + (x - 3.98) + ' ' + (y - 0.19) + 'q.37 -3.4 3.71 -3.96';
		return [line(lens, 2.08, 0.135 * catchLight), line(stem, 2.08), trace(line(glint, 1.68), catchLight)];
	},
	data(t: number) {
		const [tray, , tip, , arrow] = parts.data;
		const incoming = lift(t, 0.03, 0.44, 0.89), outgoing = lift(t, 0.3, 0.69, 1), settle = ramp(t, 0.34, 0.92);
		const drop = 3.19 * incoming - 1.22 * lift(t, 0, 0.17, 0.4) + 0.48 * settle;
		const send = 2.74 * lift(t, 0, 0.28, 0.66) - 1.36 * outgoing - 0.49 * settle;
		const base = interpolate(tray, 'M2.3 11.55L2.3 16.96C2.3 19.89 3.67 21.34 6.4 21.34L17.6 21.34C20.33 21.34 21.7 19.89 21.7 16.96L21.7 11.55', incoming);
		return [line(base, 1.86), line('M7.8 ' + (3.3 + 0.8 * drop) + 'V' + (14.6 + drop), 1.86), line(shift(tip, 0, drop), 1.86),
		line('M16.4 ' + (14.6 + 0.7 * send) + 'V' + (3.3 + send), 1.86), line(shift(arrow, 0, send), 1.86),
		line('M3 16.9Q12 ' + (19.6 + incoming) + ' 21 16.9L20.5 19.2Q19.5 20.6 17.6 20.6H6.4Q3.8 20.6 3 16.9Z', 0, 0.19 * settle)];
	},
	identity(t: number) {
		const inset = ramp(t, 0, 0.67), draw = ramp(t, 0.08, 0.96), nod = lift(t, 0, 0.24, 0.63);
		const face = interpolate(parts.identity[0], 'M15.05 9.57C15.05 11.3 13.78 12.6 12 12.6C10.22 12.6 8.95 11.3 8.95 9.57C8.95 7.84 10.22 6.54 12 6.54C13.78 6.54 15.05 7.84 15.05 9.57Z', inset);
		const arc = interpolate(parts.identity[1], shoulders, inset);
		const x = 3.5 + 2.22 * inset, y = 20.65 - 1.37 * inset;
		return [line(shift(face, 0, 0.69 * nod), 1.96 - 0.15 * inset, 0.13 * inset), line(arc, 1.96 - 0.15 * inset),
		trace(line('M' + x + ' ' + y + 'C' + (x - 2.19) + ' ' + (y - 1.86) + ' 2.45 14.97 2.45 12C2.45 6.48 6.48 2.45 12 2.45C17.52 2.45 21.55 6.48 21.55 12C21.55 17.52 17.52 21.55 12 21.55Q8.3 21.55 ' + x + ' ' + y + 'Z', 1.81), draw)];
	},
	domains(t: number) {
		const [edge, left, right] = parts.domains;
		const turn = ramp(t, 0, 0.94), lat = lift(t, 0, 0.45, 1);
		const skew = 4.5 * Math.sin(turn * Math.PI * 2) * (1 - 0.42 * turn);
		const span = 1 - 0.49 * lat + 0.13 * turn;
		const bend = (d: string) => {
			let i = 0;
			return d.replace(number, (s) => {
				const j = i++, x = +s;
				if (j % 2) return s;
				return String(round(12 + (x - 12) * span + skew * Math.min(1, Math.abs(x - 12) / 3.3)));
			});
		};
		return [line(edge, 1.72, 0.1 * turn), line(bend(left), 1.72), line(bend(right), 1.72), line('M2.6 12Q12 ' + (12 + 4.4 * lat) + ' 21.4 12', 1.72)];
	},
	login(t: number) {
		const [body, hasp, slot] = parts.login;
		const press = lift(t, 0, 0.36, 0.78), seat = 0.75 * lift(t, 0.22, 0.49, 0.87), glow = ramp(t, 0.28, 0.84);
		const bow = interpolate(hasp, 'M6.8 10.5L6.8 8.6C6.8 5.9 8.53 4.5 12 4.5C15.47 4.5 17.2 5.9 17.2 8.6L17.2 10.5', press);
		const keyhole = interpolate(slot, 'M12 14.6L12 17.6', glow);
		return [line(shift(body, 0, seat), 1.95, 0.16 * glow), line(shift(bow, 0, seat), 1.95), line(shift(keyhole, 0, seat), 1.95), disk(12, 14.53 + seat, 1.53, glow)];
	},
	privacy(t: number) {
		const [edge, tick] = parts.privacy;
		const brace = ramp(t, 0, 0.7), set = lift(t, 0.2, 0.55, 0.95);
		const shield = interpolate(edge, 'M12 1.77C14.55 3.78 17.4 4.87 21.17 5.19L21.17 10.1C21.17 15.14 18.18 19.03 12 22.05C5.82 19.03 2.83 15.14 2.83 10.1L2.83 5.19C6.6 4.87 9.45 3.78 12 1.77Z', 0.8 * brace + 0.2 * set);
		const stamp = interpolate(tick, 'M7.53 11.49C8.78 12.26 9.78 13.41 10.85 15.05C12.52 12.4 14.54 10.15 16.91 8.6', brace);
		return [line(shield, 1.91, 0.145 * brace), trace(line(stamp, 1.91 + 0.2 * brace), 1 - 0.76 * lift(t, 0, 0.32, 0.94))];
	},
	billing(t: number) {
		const [card, , detail] = parts.billing;
		const sweep = lift(t, 0, 0.37, 0.87), reveal = ramp(t, 0.28, 0.92), shine = lift(t, 0.29, 0.55, 0.94);
		const y = 9.3 + 2.35 * sweep - 0.58 * reveal;
		const mark = interpolate(detail, 'M6.35 14.92L10.79 14.92C11.67 14.92 12.26 14.73 12.75 14.34', reveal);
		return [line(card, 1.9), line('M2.5 ' + y + 'H21.5', 1.9 + 0.38 * shine),
		line('M2.5 ' + y + 'V8.75Q2.5 4.65 6.45 4.65H17.55Q21.5 4.65 21.5 8.75V' + y + 'Z', 0, 0.23 * reveal),
		trace(line(mark, 1.9), 1 - 0.8 * lift(t, 0.02, 0.3, 0.76)),
		line('M' + (15.91 + 1.6 * shine) + ' 14.92H18.16', 1.95, 0, ramp(t, 0.52, 0.9))];
	},
	style(t: number) {
		const [outline, ...paints] = parts.style;
		const dab = lift(t, 0.1, 0.52, 1), tint = ramp(t, 0.24, 0.89);
		const rim = interpolate(outline, 'M11.5 2.55C6.15 2.55 2.28 6.76 2.28 11.95C2.28 17.46 6.57 21.6 11.9 21.6C14.2 21.6 14.12 20.25 12.53 18.37C10.7 16.31 11.66 12.95 15.3 12.95L17.65 12.95C20.63 12.95 21.75 12.24 21.75 10.5C21.75 5.94 16.88 2.55 11.5 2.55Z', 0.8 * dab + 0.2 * tint);
		return [line(rim, 1.98, 0.14 * tint), ...paints.map((p, i) => {
			const dot = lift(t, i * 0.185, 0.22 + i * 0.185, 0.55 + i * 0.185);
			return line(shift(p, (1 - i) * 0.51 * dot, 0.16 * dot), 1.98 + 1.76 * dot + 0.46 * tint);
		})];
	},
	region(t: number) {
		const [bar, stem, brush, cross, letter, bridge] = parts.region;
		const left = lift(t, 0, 0.31, 0.74), right = lift(t, 0.26, 0.68, 1), end = ramp(t, 0.34, 0.92);
		const sweep = interpolate(brush, 'M12.15 5.94C11.89 10.7 8.02 15.19 2.37 17.78', left);
		const a = interpolate(letter, 'M10.11 21L15.28 7.59C15.84 6.15 16.51 6.15 17.05 7.59L22.05 21', 0.59 * right + 0.41 * end);
		return [line(bar, 1.85 + 0.29 * left), line(stem, 1.85), trace(line(sweep, 1.85 + 0.41 * left), 1 - 0.51 * lift(t, 0, 0.16, 0.53)),
		line(shift(cross, -0.7 * right, -0.94 * right), 1.85), line(a, 1.85 + 0.33 * right + 0.13 * end),
		trace(line(shift(bridge, 0, -1.07 * right - 0.36 * end), 1.85 + 0.17 * end), 1 - lift(t, 0.15, 0.45, 0.93))];
	},
	notice(t: number) {
		const [bell, stem, clapper] = parts.notice;
		const swing = (k: number) => lift(k, 0, 0.22, 0.46) - 0.61 * lift(k, 0.27, 0.54, 0.79) + 0.22 * lift(k, 0.6, 0.79, 1);
		const ring = swing(t), sway = swing(clamp((t - 0.085) / 0.915));
		const sound = ramp(t, 0.25, 0.83);
		const lean = (d: string, degrees: number) => {
			const theta = degrees * Math.PI / 180, c = Math.cos(theta), s = Math.sin(theta);
			const coords = (d.match(number) ?? []).map(Number);
			let i = 0;
			return d.replace(number, () => {
				const j = i & ~1, x = coords[j] - 12, y = coords[j + 1] - 3.4;
				return String(round(i++ % 2 ? 3.4 + x * s + y * c : 12 + x * c - y * s));
			});
		};
		const body = interpolate(bell, 'M5.97 10.4C5.97 6.1 7.92 3.7 12 3.7C16.08 3.7 18.03 6.1 18.03 10.4C18.03 13.15 18.61 14.02 19.56 15.43C20.66 17.01 20.05 17.8 17.73 17.8L6.27 17.8C3.95 17.8 3.34 17.01 4.44 15.43C5.39 14.02 5.97 13.15 5.97 10.4Z', sound);
		return [line(lean(body, -8.65 * ring), 1.91, 0.14 * sound), line(stem, 1.91), line(lean(clapper, -12.1 * sway), 1.91),
		trace(line('M2.08 9.17Q2.32 4.7 5.57 2.45', 1.73), ramp(t, 0.34, 0.77)),
		trace(line('M21.92 9.17Q21.68 4.7 18.43 2.45', 1.73), ramp(t, 0.21, 0.65))];
	},
	chip(t: number) {
		const curl = ramp(t, 0, 0.72), join = ramp(t, 0.19, 0.81);
		const curve = interpolate('M8.2 4.35Q12.75 7.37 15.8 12Q12.75 16.63 8.2 19.65', 'M12 2.45Q16.69 2.45 16.69 7.08Q16.69 11.71 12 11.71', curl);
		const other = interpolate('M8.2 19.65Q8.2 19.65 8.2 19.65Q8.2 19.65 8.2 19.65', 'M12 11.71Q7.31 11.71 7.31 7.08Q7.31 2.45 12 2.45', curl);
		return [line(curve, 2.35), trace(line(other, 2.35), join), trace(line(parts.identity[1], 2.35), ramp(t, 0.39, 0.99))];
	},
	eclipse(t: number) {
		const disc = 'M16.95 12C16.95 14.87 14.87 16.95 12 16.95C9.13 16.95 7.05 14.87 7.05 12C7.05 9.13 9.13 7.05 12 7.05C13.435 7.05 14.6725 7.57 15.55125 8.44875C16.43 9.3275 16.95 10.565 16.95 12';
		const cover = ramp(t, 0.16, 0.99), light = 1 - ramp(t, 0, 0.54);
		return [line(interpolate(disc, moon, cover), 1.92 + 0.04 * cover), ...rays.map((ray) => trace(line(ray, 1.92, 0, light), light))];
	}
};

const gesture = (name: keyof typeof draw, ms: number): Gesture => ({ ms, draw: draw[name] });

export const gestures = {
	reading: gesture('read', 440),
	sending: gesture('write', 470),
	search: gesture('index', 420),
	import: gesture('data', 450),
	profile: gesture('identity', 410),
	domains: gesture('domains', 480),
	security: gesture('login', 380),
	privacy: gesture('privacy', 390),
	account: gesture('billing', 410),
	appearance: gesture('style', 470),
	region: gesture('region', 450),
	notify: gesture('notice', 480)
};
export const accountGesture = gesture('chip', 380);
export const themeGesture = gesture('eclipse', 340);
