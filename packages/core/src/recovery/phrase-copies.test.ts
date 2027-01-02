import { expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ saveBlob: vi.fn() }));
vi.mock('$platform', () => ({ platform }));
vi.mock('./kit', () => ({ RECOVERY_KIT_FILENAME: 'words.pdf', recoveryKitBlob: () => new Blob() }));

const { PhraseCopies } = await import('./phrase-copies.svelte');

it('counts failed downloads in a row and forgets them once one works', async () => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	platform.saveBlob.mockRejectedValueOnce(new Error('no')).mockRejectedValueOnce(new Error('no')).mockResolvedValueOnce(undefined);
	const copies = new PhraseCopies();
	await copies.download([], '');
	await copies.download([], '');
	expect(copies.failures).toBe(2);
	expect(copies.pdf).toBe(false);
	expect(copies.error).not.toBe('');
	await copies.download([], '');
	expect(copies.failures).toBe(0);
	expect(copies.pdf).toBe(true);
	expect(copies.error).toBe('');
});
