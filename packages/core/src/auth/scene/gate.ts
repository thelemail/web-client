export type GateStage = 'closed' | 'ajar' | 'half' | 'open';

export const GATE_ANGLE: Record<GateStage, number> = { closed: 0, ajar: 41, half: 68, open: 103 };

const HINGE_X = 38;
const HORIZON = 220;
const DEPTH = 165;
const MAX_LAG = 36;

export function swing(path: string, angle: number): string {
	if (angle === 0) return path;
	const turn = (angle * Math.PI) / 180;
	const cos = Math.cos(turn);
	const sin = Math.sin(turn);
	return path.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, a: string, b: string) => {
		const x = Number(a);
		const scale = DEPTH / (DEPTH + x * sin);
		const px = HINGE_X + (x * cos - HINGE_X) * scale;
		const py = HORIZON + (Number(b) - HORIZON) * scale;
		return `${px.toFixed(2)} ${py.toFixed(2)}`;
	});
}

export function swingTiming(from: number, to: number, leaf: number): { delay: number; duration: number } {
	const distance = Math.abs(to - from);
	const order = to > from ? leaf : 1 - leaf;
	return { delay: order * Math.min(MAX_LAG, distance), duration: 330 + Math.min(300, distance * 4) };
}

export function settle(t: number): number {
	return 1 - (1 - t) ** 3 * (1 + 3 * t);
}
