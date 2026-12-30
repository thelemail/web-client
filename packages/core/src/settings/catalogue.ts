import type { IconName } from '$core/icons/liaison';
import { m } from '$paraglide/messages.js';
import { SUBPAGES, sectionLabel, type SectionId, type SubpageId } from './data';
import type { Findable } from './find';

type Text = () => string;

interface Entry {
	id: string;
	page: SectionId | SubpageId;
	icon: IconName;
	title: Text;
	words: Text;
	fallback?: string;
}

export interface Setting extends Findable {
	id: string;
	page: SectionId | SubpageId;
	icon: IconName;
}

const entry = (
	page: Entry['page'],
	id: string,
	icon: IconName,
	title: Text,
	words: Text,
	fallback?: string
): Entry => ({ id, page, icon, title, words, fallback });

const ENTRIES: Entry[] = [
	entry('reading', 'mark-read', 'read', m.settings_reading_mark_read, m.settings_words_mark_read),
	entry('reading', 'reply-button', 'reply', m.settings_sending_reply_button, m.settings_words_reply_button),
	entry('sending', 'sending-identity', 'at', m.settings_profile_sending_identity, m.settings_words_identity),
	entry('sending', 'reply-address', 'reply', m.settings_profile_reply_address, m.settings_words_reply_to),
	entry('sending', 'signature', 'signature', m.settings_profile_signature, m.settings_words_signature),
	entry('sending', 'confirm-external', 'sent', m.settings_sending_confirm_external, m.settings_words_external),
	entry('sending', 'warn-subject', 'warning', m.settings_sending_warn_subject, m.settings_words_subject),
	entry('sending', 'warn-unencrypted', 'unlock', m.settings_sending_warn_unencrypted, m.settings_words_unencrypted),
	entry('collections', 'folders', 'folder', m.mail_collection_folders, m.settings_words_folders),
	entry('collections', 'labels', 'label', m.mail_collection_labels, m.settings_words_labels),
	entry('search', 'search-index', 'search', m.settings_search_index, m.settings_words_index),
	entry('search', 'search-meaning', 'search', m.settings_search_meaning, m.settings_words_meaning, 'search-index'),
	entry('search', 'search-ocr', 'image', m.settings_search_ocr, m.settings_words_ocr, 'search-index'),
	entry('search', 'search-rebuild', 'sync', m.settings_search_rebuild, m.settings_words_rebuild, 'search-index'),
	entry('search', 'search-clear', 'trash', m.settings_search_clear, m.settings_words_clear, 'search-index'),
	entry('search', 'search-cloud', 'sync', m.settings_search_cloud_title, m.settings_words_cloud, 'search-index'),
	entry('search', 'search-history', 'history', m.settings_search_history, m.settings_words_history, 'search-index'),
	entry('import', 'import-mail', 'file-upload', m.settings_import_title, m.settings_words_import),
	entry('import', 'export-data', 'download', m.settings_account_export_row, m.settings_words_export),
	entry('profile', 'display-name', 'profile', m.settings_profile_display_name, m.settings_words_name),
	entry('profile', 'photo', 'camera', m.settings_profile_change_photo, m.settings_words_photo),
	entry('profile', 'addresses', 'at', m.settings_profile_addresses, m.settings_words_addresses),
	entry('addresses', 'forwarding', 'forward', m.settings_find_forwarding, m.settings_words_forwarding, 'address-list'),
	entry('addresses', 'delegation', 'team', m.settings_find_delegation, m.settings_words_delegation, 'address-list'),
	entry('domains', 'custom-domains', 'domain', m.settings_nav_domains, m.settings_words_domains),
	entry('domains', 'catch-all', 'inbox', m.settings_catchall_title, m.settings_words_catchall, 'custom-domains'),
	entry('security', 'recovery', 'support', m.settings_security_recovery_title, m.settings_words_recovery, 'account-origin'),
	entry('security', 'offline-kit', 'archive', m.offline_kit_title, m.settings_words_offline_kit, 'account-origin'),
	entry('security', 'password', 'secure', m.settings_security_password_title, m.settings_words_password, 'account-origin'),
	entry('security', 'two-step', 'passkey', m.settings_find_passkeys, m.settings_words_passkeys, 'account-origin'),
	entry('security', 'sessions', 'system', m.settings_security_sessions, m.settings_words_sessions, 'account-origin'),
	entry('security', 'security-log', 'history', m.settings_security_log, m.settings_words_log, 'account-origin'),
	entry('privacy', 'remote-images', 'image', m.settings_security_remote_images, m.settings_words_images),
	entry('privacy', 'strip-tracking', 'link', m.settings_security_strip_tracking, m.settings_words_tracking),
	entry('privacy', 'spam-headers', 'spam', m.settings_security_spam_headers, m.settings_words_spam),
	entry('privacy', 'blocked-senders', 'block-person', m.settings_nav_blocked, m.settings_words_blocked),
	entry('privacy', 'keys', 'passkey', m.settings_security_keys_title, m.settings_words_keys),
	entry('privacy', 'contact-keys', 'contacts', m.settings_security_contact_keys_row, m.settings_words_contact_keys),
	entry('account', 'plan', 'billing', m.settings_account_current_plan, m.settings_words_plan),
	entry('account', 'members', 'team', m.settings_member_title_business, m.settings_words_members, 'plan'),
	entry('account', 'delete-account', 'trash', m.settings_account_delete_title, m.settings_words_delete),
	entry('appearance', 'theme', 'appearance', m.settings_appearance_colour_mode, m.settings_words_theme),
	entry('region', 'language', 'language', m.settings_region_language, m.settings_words_language),
	entry('region', 'time-zone', 'domain', m.settings_region_time_zone, m.settings_words_time_zone),
	entry('region', 'date-format', 'scheduled', m.settings_region_date_format, m.settings_words_date),
	entry('region', 'time-format', 'snoozed', m.settings_region_time_format, m.settings_words_time),
	entry('notify', 'new-mail', 'notifications', m.settings_notify_new_mail, m.settings_words_alerts),
	entry('notify', 'reminders', 'scheduled', m.settings_notify_reminders_browser, m.settings_words_reminders),
	entry('notify', 'default-reminder', 'alarm-alert', m.settings_notify_reminder_default, m.settings_words_reminders),
	entry('about', 'updates', 'sync', m.settings_about_updates, m.settings_words_updates)
];

const QUICK = ['signature', 'two-step', 'forwarding', 'theme', 'mark-read'];

export function parentOf(page: SectionId | SubpageId): SectionId {
	return Object.hasOwn(SUBPAGES, page) ? SUBPAGES[page as SubpageId].parent : (page as SectionId);
}

export function catalogue(visible: ReadonlySet<SectionId>): Setting[] {
	return ENTRIES.filter((e) => visible.has(parentOf(e.page))).map((e) => ({
		id: e.id,
		page: e.page,
		icon: e.icon,
		title: e.title(),
		words: e.words(),
		section: sectionLabel(parentOf(e.page))
	}));
}

export function quickPicks(settings: readonly Setting[]): Setting[] {
	return QUICK.flatMap((id) => settings.find((s) => s.id === id) ?? []);
}

export function fallbackFor(id: string): string | undefined {
	return ENTRIES.find((e) => e.id === id)?.fallback;
}
