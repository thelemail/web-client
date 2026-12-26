import type { IconName } from '$core/icons/liaison';
import { m } from '$paraglide/messages.js';
import type { MarkReadOption } from '$core/stores/accountSettings.svelte';

export type SectionId =
	| 'profile'
	| 'addresses'
	| 'domains'
	| 'sending'
	| 'reading'
	| 'search'
	| 'security'
	| 'blocked'
	| 'collections'
	| 'import'
	| 'notify'
	| 'region'
	| 'appearance'
	| 'account'
	| 'about';

export interface SectionMeta {
	id: SectionId;
	icon: IconName;
	label: () => string;
}

export type SectionGroupId = 'account' | 'mail' | 'app';

export interface SectionGroup {
	id: SectionGroupId;
	label: () => string;
	sections: SectionMeta[];
}

export const SECTION_GROUPS: SectionGroup[] = [
	{
		id: 'account',
		label: m.settings_nav_group_account,
		sections: [
			{ id: 'profile', icon: 'profile', label: m.settings_nav_profile },
			{ id: 'addresses', icon: 'at', label: m.settings_nav_addresses },
			{ id: 'domains', icon: 'domain', label: m.settings_nav_domains },
			{ id: 'account', icon: 'billing', label: m.settings_nav_account },
			{ id: 'security', icon: 'privacy', label: m.settings_nav_security }
		]
	},
	{
		id: 'mail',
		label: m.settings_nav_group_mail,
		sections: [
			{ id: 'sending', icon: 'compose', label: m.settings_nav_sending },
			{ id: 'reading', icon: 'read', label: m.settings_nav_reading },
			{ id: 'search', icon: 'search', label: m.settings_nav_search },
			{ id: 'collections', icon: 'folder', label: m.settings_nav_collections },
			{ id: 'blocked', icon: 'block-person', label: m.settings_nav_blocked },
			{ id: 'import', icon: 'transfer', label: m.settings_nav_import }
		]
	},
	{
		id: 'app',
		label: m.settings_nav_group_app,
		sections: [
			{ id: 'notify', icon: 'notifications', label: m.settings_nav_notify },
			{ id: 'region', icon: 'language', label: m.settings_nav_region },
			{ id: 'appearance', icon: 'appearance', label: m.settings_nav_appearance },
			{ id: 'about', icon: 'info', label: m.settings_nav_about }
		]
	}
];

export const SECTIONS: SectionMeta[] = SECTION_GROUPS.flatMap((g) => g.sections);

export interface NavPlatform {
	notifications?: unknown;
	updates?: unknown;
	mirror?: unknown;
}

export function visibleGroups(platform: NavPlatform): SectionGroup[] {
	const shown = (id: SectionId) =>
		(id !== 'notify' || !!platform.notifications) && (id !== 'about' || !!platform.updates) && (id !== 'search' || !platform.mirror);
	return SECTION_GROUPS.map((g) => ({ ...g, sections: g.sections.filter((sec) => shown(sec.id)) })).filter(
		(g) => g.sections.length > 0
	);
}

export type TwoFaSetupMethod = 'totp' | 'key' | 'device';
export type CeremonyKind =
	| 'recovery'
	| 'password'
	| 'twofa'
	| 'keys'
	| 'delete'
	| 'alias'
	| 'member'
	| 'familyInvite'
	| 'family';

export interface SettingsState {
	replyDefault: 'reply' | 'all';
	confirmExternal: boolean;
	confirmSubject: boolean;
	confirmUnencrypted: boolean;

	markRead: MarkReadOption;

	stripTrack: boolean;
	shareSpamHeaders: boolean;

	dateFmt: 'dmy' | 'mdy' | 'iso';
	timeFmt: '24' | '12';
}

export const SETTINGS_DEFAULTS: SettingsState = {
	replyDefault: 'reply',
	confirmExternal: true,
	confirmSubject: true,
	confirmUnencrypted: true,

	markRead: 'after_2s',

	stripTrack: true,
	shareSpamHeaders: false,

	dateFmt: 'dmy',
	timeFmt: '24'
};

export function sectionIdFromPath(pathname: string): string {
	const parts = pathname.split('/').filter(Boolean);
	const i = parts.indexOf('settings');
	return (i === -1 ? parts.at(-1) : parts[i + 1]) ?? '';
}

export function sectionLabelFromPath(pathname: string): string {
	const id = sectionIdFromPath(pathname);
	return SECTIONS.find((sec) => sec.id === id)?.label() ?? m.settings_nav_fallback();
}
