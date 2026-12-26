import { describe, expect, it } from 'vitest';
import { SECTIONS, SECTION_GROUPS, sectionIdFromPath, sectionLabelFromPath, visibleGroups } from './data';
import { m } from '$paraglide/messages.js';

const ids = (groups: ReturnType<typeof visibleGroups>) => groups.map((g) => [g.id, g.sections.map((s) => s.id)]);

describe('settings nav data', () => {
	it('lists every section exactly once', () => {
		const all = SECTION_GROUPS.flatMap((g) => g.sections.map((s) => s.id));
		expect(new Set(all).size).toBe(all.length);
		expect(SECTIONS.map((s) => s.id)).toEqual(all);
		expect(all).toHaveLength(14);
	});

	it('groups mail, account and app settings in a fixed order', () => {
		expect(ids(visibleGroups({ notifications: {}, updates: {} }))).toEqual([
			['mail', ['reading', 'sending', 'collections', 'search', 'import']],
			['account', ['profile', 'domains', 'security', 'privacy', 'account']],
			['app', ['appearance', 'region', 'notify', 'about']]
		]);
	});

	it('hides search settings on the desktop app, which keeps its own index', () => {
		expect(ids(visibleGroups({ mirror: {} }))[0]).toEqual(['mail', ['reading', 'sending', 'collections', 'import']]);
	});

	it('drops notifications and about where the platform lacks them', () => {
		expect(ids(visibleGroups({}))[2]).toEqual(['app', ['appearance', 'region']]);
		expect(ids(visibleGroups({ notifications: {} }))[2]).toEqual(['app', ['appearance', 'region', 'notify']]);
		expect(ids(visibleGroups({ calendar: true }))[2]).toEqual(['app', ['appearance', 'region', 'notify']]);
		expect(ids(visibleGroups({ updates: {} }))[2]).toEqual(['app', ['appearance', 'region', 'about']]);
	});

	it('never keeps an empty group', () => {
		for (const platform of [{}, { notifications: {} }, { updates: {} }, { notifications: {}, updates: {} }]) {
			expect(visibleGroups(platform).every((g) => g.sections.length > 0)).toBe(true);
		}
	});

	it('keeps address and block list pages under their section', () => {
		expect(sectionIdFromPath('/u/0/settings/addresses/abc')).toBe('profile');
		expect(sectionIdFromPath('/u/0/settings/blocked')).toBe('privacy');
		expect(sectionIdFromPath('/u/0/settings/domains/new')).toBe('domains');
		expect(sectionLabelFromPath('/u/0/settings/blocked')).toBe(m.settings_nav_blocked());
	});

	it('names the region section the same way everywhere', () => {
		expect(sectionLabelFromPath('/u/0/settings/region')).toBe(m.settings_nav_region());
	});
});
