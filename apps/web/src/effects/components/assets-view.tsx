"use client";

import { useEffect, useRef, useCallback } from "react";
import { toast } from "sonner";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { effectsRegistry, EFFECT_TARGET_ELEMENT_TYPES } from "@/effects";
import { effectPreviewService } from "@/services/renderer/effect-preview";
import { useEditor } from "@/editor/use-editor";
import { usePropertiesStore } from "@/components/editor/panels/properties/stores/properties-store";
import { buildEffectElement } from "@/timeline/element-utils";
import type { EffectDefinition } from "@/effects/types";

export function EffectsView() {
	const effects = effectsRegistry.getAll();

	return (
		<PanelView title="Efeitos">
			<p className="text-muted-foreground px-0.5 pb-3 text-xs text-balance">
				Selecione uma foto ou vídeo na linha do tempo e clique no +, ou arraste
				o efeito até o clipe. Sem nada selecionado, ele vale para o vídeo todo.
			</p>
			<EffectsGrid effects={effects} />
		</PanelView>
	);
}

function EffectsGrid({ effects }: { effects: EffectDefinition[] }) {
	return (
		<div
			className="grid gap-2"
			style={{ gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))" }}
		>
			{effects.map((effect) => (
				<EffectItem key={effect.type} effect={effect} />
			))}
		</div>
	);
}

function EffectPreviewCanvas({ effectType }: { effectType: string }) {
	const canvasRef = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const render = () => {
			if (canvasRef.current) {
				effectPreviewService.renderPreview({
					effectType,
					params: {},
					targetCanvas: canvasRef.current,
				});
			}
		};

		render();
		return effectPreviewService.onPreviewImageReady({ callback: render });
	}, [effectType]);

	return <canvas ref={canvasRef} className="size-full" />;
}

function EffectItem({ effect }: { effect: EffectDefinition }) {
	const editor = useEditor();
	const setPropertiesTab = usePropertiesStore((state) => state.setActiveTab);

	const handleAddToTimeline = useCallback(() => {
		const clips = editor.timeline
			.getElementsWithTracks({
				elements: editor.selection.getSelectedElements(),
			})
			.filter(({ element }) =>
				EFFECT_TARGET_ELEMENT_TYPES.some((type) => type === element.type),
			);
		if (clips.length > 0) {
			for (const { track, element } of clips) {
				editor.timeline.addClipEffect({
					trackId: track.id,
					elementId: element.id,
					effectType: effect.type,
				});
			}
			const { element } = clips[0];
			setPropertiesTab({ elementType: element.type, tabId: "effects" });
			return;
		}

		if (effect.clipHint) {
			toast.info(effect.clipHint);
			return;
		}

		const currentTime = editor.playback.getCurrentTime();
		const element = buildEffectElement({
			effectType: effect.type,
			startTime: currentTime,
		});

		editor.timeline.insertElement({
			placement: { mode: "auto", trackType: "effect" },
			element,
		});
	}, [editor, effect.type, effect.clipHint, setPropertiesTab]);

	const preview = <EffectPreviewCanvas effectType={effect.type} />;

	return (
		<DraggableItem
			name={effect.name}
			preview={preview}
			dragData={{
				id: effect.type,
				name: effect.name,
				type: "effect",
				effectType: effect.type,
				targetElementTypes: EFFECT_TARGET_ELEMENT_TYPES,
			}}
			onAddToTimeline={handleAddToTimeline}
			aspectRatio={1}
			isRounded
			variant="card"
			containerClassName="w-full"
		/>
	);
}
