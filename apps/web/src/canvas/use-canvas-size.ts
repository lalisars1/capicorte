import { useEditor } from "@/editor/use-editor";
import type { TCanvasSize } from "@/project/types";
import { withProportion, withResolution } from "./resolution";

/** Canvas size of the open project and the ways to change it. */
export function useCanvasSize() {
	const editor = useEditor();
	const settings = useEditor((e) => e.project.getActive().settings);
	const { canvasSize } = settings;
	const mode = settings.canvasSizeMode ?? "preset";

	const update = ({
		size,
		nextMode,
	}: {
		size: TCanvasSize;
		nextMode: "preset" | "custom";
	}) => {
		const last = settings.lastCustomCanvasSize;
		const hasNewSize =
			size.width !== canvasSize.width || size.height !== canvasSize.height;
		const hasNewCustomSize =
			nextMode === "custom" &&
			(last?.width !== size.width || last?.height !== size.height);
		if (!hasNewSize && !hasNewCustomSize && nextMode === mode) return;

		editor.project.updateSettings({
			settings: {
				canvasSizeMode: nextMode,
				...(hasNewSize && { canvasSize: size }),
				...(hasNewCustomSize && { lastCustomCanvasSize: size }),
			},
		});
	};

	return {
		canvasSize,
		mode,
		lastCustomCanvasSize: settings.lastCustomCanvasSize ?? null,
		setCustomSize: (size: TCanvasSize) => update({ size, nextMode: "custom" }),
		setResolution: (shortSide: number) =>
			update({
				size: withResolution({ size: canvasSize, shortSide }),
				nextMode: mode,
			}),
		setProportion: (proportion: TCanvasSize) =>
			update({
				size: withProportion({ size: canvasSize, proportion }),
				nextMode: "preset",
			}),
	};
}
