import type { IconName } from '$core/icons/liaison';
import { m } from '$paraglide/messages.js';
import type { MarkReadOption } from '$core/stores/accountSettings.svelte';

export type SectionId =
	| 'reading'
	| 'sending'
	| 'collections'
	| 'search'
	| 'import'
	| 'profile'
	| 'domains'
	| 'security'
	| 'privacy'
	| 'account'
	| 'appearance'
	| 'region'
	| 'notify'
	| 'about';

export type SubpageId = 'addresses' | 'blocked';

export interface SectionMeta {
	id: SectionId;
	icon: IconName;
	label: () => string;
}

export type SectionGroupId = 'mail' | 'account' | 'app';

export interface SectionGroup {
	id: SectionGroupId;
	label: () => string;
	sections: SectionMeta[];
}

export const SECTION_GROUPS: SectionGroup[] = [
	{
		id: 'mail',
		label: m.settings_nav_group_mail,
		sections: [
			{ id: 'reading', icon: 'read', label: m.settings_nav_reading },
			{ id: 'sending', icon: 'compose', label: m.settings_nav_sending },
			{ id: 'collections', icon: 'folder', label: m.settings_nav_collections },
			{ id: 'search', icon: 'search', label: m.settings_nav_search },
			{ id: 'import', icon: 'transfer', label: m.settings_nav_import }
		]
	},
	{
		id: 'account',
		label: m.settings_nav_group_account,
		sections: [
			{ id: 'profile', icon: 'profile', label: m.settings_nav_profile },
			{ id: 'domains', icon: 'domain', label: m.settings_nav_domains },
			{ id: 'security', icon: 'secure', label: m.settings_nav_signin },
			{ id: 'privacy', icon: 'privacy', label: m.settings_nav_privacy },
			{ id: 'account', icon: 'billing', label: m.settings_nav_account }
		]
	},
	{
		id: 'app',
		label: m.settings_nav_group_app,
		sections: [
			{ id: 'appearance', icon: 'appearance', label: m.settings_nav_appearance },
			{ id: 'region', icon: 'language', label: m.settings_nav_region },
			{ id: 'notify', icon: 'notifications', label: m.settings_nav_notify },
			{ id: 'about', icon: 'info', label: m.settings_nav_about }
		]
	}
];

export const SECTIONS: SectionMeta[] = SECTION_GROUPS.flatMap((g) => g.sections);

export const SUBPAGES: Record<SubpageId, { parent: SectionId; label: () => string }> = {
	addresses: { parent: 'profile', label: m.settings_nav_addresses },
	blocked: { parent: 'privacy', label: m.settings_nav_blocked }
};

export interface NavPlatform {
	notifications?: unknown;
	updates?: unknown;
	mirror?: unknown;
	calendar?: boolean;
}

export function visibleGroups(platform: NavPlatform): SectionGroup[] {
	const shown = (id: SectionId) =>
		(id !== 'notify' || !!platform.notifications || !!platform.calendar) &&
		(id !== 'about' || !!platform.updates) &&
		(id !== 'search' || !platform.mirror);
	return SECTION_GROUPS.map((g) => ({ ...g, sections: g.sections.filter((sec) => shown(sec.id)) })).filter(
		(g) => g.sections.length > 0
	);
}

export type TwoFaSetupMethod = 'totp' | 'key' | 'device';
export type CeremonyKind =
	| 'offlineKit'
	| 'offlineKitFile'
	| 'password'
	| 'twofa'
	| 'passkey'
	| 'keys'
	| 'masterKey'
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

function pageIdFromPath(pathname: string): string {
	const parts = pathname.split('/').filter(Boolean);
	const i = parts.indexOf('settings');
	return (i === -1 ? parts.at(-1) : parts[i + 1]) ?? '';
}

export function subpageFromPath(pathname: string): (typeof SUBPAGES)[SubpageId] | undefined {
	const id = pageIdFromPath(pathname);
	return Object.hasOwn(SUBPAGES, id) ? SUBPAGES[id as SubpageId] : undefined;
}

export function sectionIdFromPath(pathname: string): string {
	return subpageFromPath(pathname)?.parent ?? pageIdFromPath(pathname);
}

export function sectionLabel(id: string): string {
	return SECTIONS.find((sec) => sec.id === id)?.label() ?? m.settings_nav_fallback();
}

export function sectionLabelFromPath(pathname: string): string {
	return subpageFromPath(pathname)?.label() ?? sectionLabel(pageIdFromPath(pathname));
}
