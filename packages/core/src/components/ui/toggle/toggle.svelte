<script lang="ts" module>
	import { cn } from "$core/utils.js";

	const variants = { default: "", outline: "btn-outline", star: "btn-star btn-icon" } as const;
	const sizes = { default: "", sm: "btn-sm", lg: "btn-lg" } as const;

	export type ToggleVariant = keyof typeof variants;
	export type ToggleSize = keyof typeof sizes;
	export type ToggleVariants = { variant?: ToggleVariant; size?: ToggleSize };

	export function toggleVariants({ variant = "default", size = "default" }: ToggleVariants = {}) {
		return cn("btn btn-ghost", variants[variant], sizes[size]);
	}
</script>

<script lang="ts">
	import { Toggle as TogglePrimitive } from "bits-ui";

	let {
		ref = $bindable(null),
		pressed = $bindable(false),
		class: className,
		size = "default",
		variant = "default",
		...restProps
	}: TogglePrimitive.RootProps & {
		variant?: ToggleVariant;
		size?: ToggleSize;
	} = $props();
</script>

<TogglePrimitive.Root
	bind:ref
	bind:pressed
	data-slot="toggle"
	class={cn(toggleVariants({ variant, size }), className)}
	{...restProps}
/>
