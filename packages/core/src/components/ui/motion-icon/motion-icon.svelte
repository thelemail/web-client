<script lang="ts">
	import { type PassThrough } from '$core/utils.js';
	import { bindIcon, type Gesture, type MotionIconName } from '$core/icons/motion';

	type Pose = { name: MotionIconName | Gesture; active: boolean; replay: number };

	let { name, active = false, size = 16, replay = 0, class: className, ...rest }: PassThrough<{
		name: MotionIconName | Gesture;
		active?: boolean;
		size?: number;
		replay?: number;
	}, SVGSVGElement> = $props();

	function motion(node: SVGSVGElement, current: Pose) {
		let icon = bindIcon(node, current.name, current.active);
		return {
			update(next: Pose) {
				if (next.name !== current.name) {
					icon.destroy();
					icon = bindIcon(node, next.name, next.active);
				} else if (next.replay !== current.replay) {
					icon.set(true, { replay: true });
				} else if (next.active !== current.active) {
					icon.set(next.active);
				}
				current = next;
			},
			destroy() { icon.destroy(); }
		};
	}
</script>

<svg
	use:motion={{ name, active, replay }}
	width={size}
	height={size}
	viewBox="0 0 24 24"
	data-slot="motion-icon"
	aria-hidden="true"
	focusable="false"
	class={className}
	{...rest}
></svg>
