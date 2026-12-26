"use client";

import { toast } from "sonner";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { useEditor } from "@/editor/use-editor";
import { TRANSITIONS, type TransitionType } from "@/transitions";
import {
	applyTransition,
	findTargetCuts,
	NO_CUT_MESSAGE,
} from "@/transitions/actions";
import { TransitionPreview } from "./transition-preview";

export function TransitionsView() {
	const editor = useEditor();

	const handleAdd = ({ type }: { type: TransitionType }) => {
		const targets = findTargetCuts({ editor });
		if (targets.length === 0) {
			toast.info(NO_CUT_MESSAGE);
			return;
		}
		applyTransition({ editor, targets, type });
	};

	return (
		<PanelView title="Transições">
			<p className="text-muted-foreground px-0.5 pb-3 text-xs text-balance">
				Arraste até o encontro de dois clipes, ou clique no + para usar o corte
				mais perto. Na linha do tempo, clique na transição para mudar a duração.
			</p>
			<div
				className="grid gap-2"
				style={{ gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))" }}
			>
				{TRANSITIONS.map(({ type, name }) => (
					<DraggableItem
						key={type}
						name={name}
						preview={<TransitionPreview type={type} />}
						dragData={{
							id: type,
							name,
							type: "transition",
							transitionType: type,
						}}
						onAddToTimeline={() => handleAdd({ type })}
						aspectRatio={1}
						containerClassName="w-full"
					/>
				))}
			</div>
		</PanelView>
	);
}
