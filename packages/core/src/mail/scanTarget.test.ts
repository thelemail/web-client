import { describe, expect, it } from 'vitest';
import { scanTarget } from './scanTarget';

const items = [
	{ id: 'a', filename: 'scan.png' },
	{ id: 'b', filename: 'notes.txt' },
	{ id: 'c', filename: 'scan.png' },
	{ id: 'd', filename: '' }
];

describe('scanTarget', () => {
	it('counts earlier attachments with the same name', () => {
		expect(scanTarget(items, 'a')).toEqual({ attachmentId: 'a', filename: 'scan.png', nth: 0 });
		expect(scanTarget(items, 'c')).toEqual({ attachmentId: 'c', filename: 'scan.png', nth: 1 });
		expect(scanTarget(items, 'b')).toEqual({ attachmentId: 'b', filename: 'notes.txt', nth: 0 });
	});

	it('falls back to the id alone without a name', () => {
		expect(scanTarget(items, 'd')).toEqual({ attachmentId: 'd', filename: null, nth: 0 });
		expect(scanTarget(items, 'z')).toEqual({ attachmentId: 'z', filename: null, nth: 0 });
	});
});
