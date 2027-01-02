import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { useEditor } from "@/editor/use-editor";
import { TEXT_PRESET_GROUPS, type TextPreset } from "@/text/presets";
import { buildTextElement } from "@/timeline/element-utils";
import { addMediaTime, type MediaTime, mediaTimeFromSeconds } from "@/wasm";
import { TextPresetPreview } from "./text-preset-preview";

export function TextView() {
	const editor = useEditor();

	const handleAdd = ({
		preset,
		currentTime,
	}: {
		preset: TextPreset;
		currentTime: MediaTime;
	}) => {
		if (!editor.scenes.getActiveScene()) return;

		editor.timeline.insertElement({
			element: buildTextElement({
				raw: { name: preset.name, params: preset.params },
				startTime: currentTime,
			}),
			placement: { mode: "auto" },
		});

		// At its very start the text has not come in yet, and nothing would show
		if (preset.params["animation.in"] && !editor.playback.getIsPlaying()) {
			const seconds = Number(preset.params["animation.inDuration"] ?? 1);
			editor.playback.seek({
				time: addMediaTime({
					a: currentTime,
					b: mediaTimeFromSeconds({ seconds }),
				}),
			});
		}
	};

	return (
		<PanelView title="Texto">
			<p className="text-muted-foreground px-0.5 pb-3 text-xs text-balance">
				Passe o mouse para ver o movimento. Arraste até a linha do tempo ou
				clique no +. Depois, mude o que quiser nas propriedades do texto.
			</p>
			<div className="flex flex-col gap-4">
				{TEXT_PRESET_GROUPS.map((group) => (
					<section key={group.name} aria-label={group.name}>
						<h3 className="px-0.5 pb-2 text-xs font-medium">{group.name}</h3>
						<div
							className="grid gap-2"
							style={{
								gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))",
							}}
						>
							{group.items.map((preset) => (
								<DraggableItem
									key={preset.id}
									name={preset.name}
									preview={<TextPresetPreview preset={preset} />}
									dragData={{
										id: preset.id,
										type: "text",
										name: preset.name,
										content: String(preset.params.content),
										params: preset.params,
									}}
									onAddToTimeline={({ currentTime }) =>
										handleAdd({ preset, currentTime })
									}
									containerClassName="w-full"
								/>
							))}
						</div>
					</section>
				))}
			</div>
		</PanelView>
	);
}
