<script lang="ts">
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import * as DropdownMenu from '$core/components/ui/dropdown-menu';
	import { m } from '$paraglide/messages.js';
	import { i18n, setAppLocale } from './locale.svelte';
	import { LOCALES, LOCALE_NAMES, isAppLocale, languageTag } from './locales';
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<Button {...props} variant="ghost" size="sm" aria-label={m.language_picker_label({ language: LOCALE_NAMES[i18n.locale] })}>
				{LOCALE_NAMES[i18n.locale]}<Icon icon="chevron-down" size={14} />
			</Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content class="w-44" align="end">
		<DropdownMenu.RadioGroup
			value={i18n.locale}
			onValueChange={(value) => {
				if (isAppLocale(value)) setAppLocale(value);
			}}
		>
			{#each LOCALES as locale (locale)}
				<DropdownMenu.RadioItem value={locale} lang={languageTag(locale)}>
					{LOCALE_NAMES[locale]}
				</DropdownMenu.RadioItem>
			{/each}
		</DropdownMenu.RadioGroup>
	</DropdownMenu.Content>
</DropdownMenu.Root>
