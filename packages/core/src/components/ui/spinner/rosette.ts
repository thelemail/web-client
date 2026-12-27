const PERIOD = 1.5;
const PETALS = 6;
const HALF = [
	0, 0.018, 0.069, 0.15, 0.253, 0.37, 0.491, 0.608, 0.714, 0.804, 0.875, 0.927, 0.961, 0.982, 0.993, 0.998, 1, 1, 1
];
const CYCLE = [...HALF, ...HALF.slice(0, -1).reverse()];

const fixed = (n: number) => Number(n.toFixed(3));

function petal(turn: number): string {
	const base = fixed(8.4 + 0.96 * turn);
	const shoulder = fixed(9.048 + 0.787 * turn);
	const waist = fixed(6.7 + turn);
	const tip = fixed(1.3 + 2.9 * turn);
	const neck = fixed(tip + 1.7);
	return `M12 9.5C${base} ${waist} ${shoulder} ${neck} 12 ${tip}C${fixed(24 - shoulder)} ${neck} ${fixed(24 - base)} ${waist} 12 9.5Z`;
}

const ink = (turn: number) => fixed(1 - 0.71 * turn);

export const duration = `${PERIOD}s`;
export const shapes = CYCLE.map(petal).join(';');
export const inks = CYCLE.map(ink).join(';');
export const petals = Array.from({ length: PETALS }, (_, i) => {
	const at = (PETALS - i) * PETALS;
	return {
		turn: `rotate(${(i * 360) / PETALS} 12 12)`,
		begin: `${fixed((-PERIOD * at) / (CYCLE.length - 1))}s`,
		shape: petal(CYCLE[at]),
		ink: ink(CYCLE[at])
	};
});
