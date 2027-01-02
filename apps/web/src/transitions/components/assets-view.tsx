"use client";

import { toast } from "sonner";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { useEditor } from "@/editor/use-editor";
import { TRANSITION_GROUPS, type TransitionChoice } from "@/transitions";
import {
	applyTransition,
	findTargetCuts,
	NO_CUT_MESSAGE,
} from "@/transitions/actions";
import { MyTransitions } from "./my-transitions";
import { TransitionPreview } from "./transition-preview";

export function TransitionsView() {
	const editor = useEditor();

	const handleAdd = ({ type, recipe }: TransitionChoice) => {
		const targets = findTargetCuts({ editor });
		if (targets.length === 0) {
			toast.info(NO_CUT_MESSAGE);
			return;
		}
		applyTransition({ editor, targets, type, recipe });
	};

	return (
		<PanelView title="Transições">
			<p className="text-muted-foreground px-0.5 pb-3 text-xs text-balance">
				Arraste até o encontro de dois clipes, ou clique no + para usar o corte
				mais perto. Na linha do tempo, clique na transição para mudar a duração.
			</p>
			<div className="flex flex-col gap-4">
				<MyTransitions onAdd={handleAdd} />
				{TRANSITION_GROUPS.map((group) => (
					<section key={group.name} aria-label={group.name}>
						<h3 className="px-0.5 pb-2 text-xs font-medium">{group.name}</h3>
						<div
							className="grid gap-2"
							style={{
								gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))",
							}}
						>
							{group.items.map(({ type, name }) => (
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
					</section>
				))}
			</div>
		</PanelView>
	);
}
