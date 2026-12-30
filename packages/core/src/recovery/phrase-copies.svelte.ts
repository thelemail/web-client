import { platform } from '$platform';
import { m } from '$paraglide/messages.js';
import { RECOVERY_KIT_FILENAME, recoveryKitBlob } from './kit';

export class PhraseCopies {
	pdf = $state(false);
	copied = $state(false);
	printed = $state(false);
	error = $state('');

	async download(words: string[], email: string): Promise<void> {
		this.error = '';
		try {
			await platform.saveBlob(recoveryKitBlob(words, email), RECOVERY_KIT_FILENAME);
			this.pdf = true;
		} catch (err) {
			console.warn('recovery: kit download failed', err);
			this.error = m.recovery_start_save_failed();
		}
	}

	async copy(words: string[]): Promise<void> {
		this.error = '';
		try {
			await navigator.clipboard.writeText(words.join(' '));
			this.copied = true;
		} catch (err) {
			console.warn('recovery: clipboard write failed', err);
			this.error = m.recovery_start_copy_failed();
		}
	}

	print(): void {
		this.error = '';
		window.print();
		this.printed = true;
	}
}
