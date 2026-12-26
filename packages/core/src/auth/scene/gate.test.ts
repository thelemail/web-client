import { describe, expect, it } from 'vitest';
import { settle, swing, swingTiming } from './gate';

describe('swing', () => {
	it('leaves a closed door untouched', () => {
		expect(swing('M0 263L38 189Z', 0)).toBe('M0 263L38 189Z');
	});

	it('foreshortens the far edge while the door opens', () => {
		const [, x, y] = /L(\S+) (\S+)Z/.exec(swing('M0 263L38 189Z', 68))!;
		expect(Number(x)).toBeLessThan(20);
		expect(Number(y)).toBeGreaterThan(189);
	});

	it('keeps the hinge edge at its height', () => {
		expect(swing('M0 263', 68)).toBe('M0.00 263.00');
	});
});

describe('swingTiming', () => {
	it('starts the second leaf later when opening and the first later when closing', () => {
		expect(swingTiming(0, 41, 1).delay).toBe(36);
		expect(swingTiming(0, 41, 0).delay).toBe(0);
		expect(swingTiming(41, 0, 0).delay).toBe(36);
	});

	it('caps the duration of long swings', () => {
		expect(swingTiming(0, 103, 0).duration).toBe(630);
	});
});

describe('settle', () => {
	it('starts and ends at rest', () => {
		expect(settle(0)).toBe(0);
		expect(settle(1)).toBe(1);
	});
});
