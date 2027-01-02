"use client";

import { Cloud, Copy, Ellipsis, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DriveDialog } from "@/drive/components/drive-dialog";
import type { TransitionChoice } from "@/transitions";
import {
	MAX_RECIPE_NAME_LENGTH,
	type TransitionRecipe,
} from "@/transitions/custom/recipe";
import {
	type MyTransition,
	openTransitionEditor,
	removeMyTransition,
	saveMyTransition,
	useMyTransitionsStore,
} from "@/transitions/custom/store";
import { generateUUID } from "@/utils/id";
import { IS_DESKTOP } from "@/site/desktop";
import { MixPreview } from "./mix-preview";

const SAVE_ERROR = "Não foi possível salvar a transição";

async function duplicate({ recipe }: { recipe: TransitionRecipe }) {
	const suffix = " (cópia)";
	const name = recipe.name.slice(0, MAX_RECIPE_NAME_LENGTH - suffix.length);
	try {
		await saveMyTransition({
			recipe: { ...recipe, id: generateUUID(), name: `${name}${suffix}` },
		});
	} catch {
		toast.error(SAVE_ERROR);
	}
}

async function remove({ id, recipe, updatedAt }: MyTransition) {
	try {
		await removeMyTransition({ id });
	} catch {
		toast.error("Não foi possível excluir a transição");
		return;
	}
	toast.success(`"${recipe.name}" excluída`, {
		description: "Os projetos que usam esta transição continuam com ela.",
		action: {
			label: "Desfazer",
			onClick: () =>
				void saveMyTransition({ recipe, updatedAt }).catch(() =>
					toast.error(SAVE_ERROR),
				),
		},
	});
}

/** The transitions that the user made, with what can be done to each one. */
export function MyTransitions({
	onAdd,
}: {
	onAdd: (choice: TransitionChoice) => void;
}) {
	const items = useMyTransitionsStore((state) => state.items);
	const [isDriveOpen, setIsDriveOpen] = useState(false);

	return (
		<section aria-label="Minhas transições" className="flex flex-col gap-2">
			<div className="flex h-7 items-center justify-between px-0.5">
				<h3 className="text-xs font-medium">Minhas transições</h3>
				{IS_DESKTOP && (
					<Button
						variant="ghost"
						size="sm"
						title="Salvar ou baixar pelo Google Drive"
						onClick={() => setIsDriveOpen(true)}
					>
						<Cloud />
						Google Drive
					</Button>
				)}
			</div>
			<Button
				variant="outline"
				className="w-full"
				onClick={() => openTransitionEditor({ recipe: null })}
			>
				<Plus />
				Criar transição
			</Button>
			{items.length > 0 && (
				<div
					className="grid gap-2"
					style={{
						gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))",
					}}
				>
					{items.map((item) => (
						<Card key={item.id} item={item} onAdd={onAdd} />
					))}
				</div>
			)}
			{IS_DESKTOP && (
				<DriveDialog
					isOpen={isDriveOpen}
					onOpenChange={setIsDriveOpen}
					initialTab="transitions"
				/>
			)}
		</section>
	);
}

function Card({
	item,
	onAdd,
}: {
	item: MyTransition;
	onAdd: (choice: TransitionChoice) => void;
}) {
	const { id, recipe } = item;
	return (
		<div className="group/mine relative" data-my-transition={id}>
			<DraggableItem
				name={recipe.name}
				preview={<MixPreview type="custom" recipe={recipe} />}
				dragData={{
					id,
					name: recipe.name,
					type: "transition",
					transitionType: "custom",
					recipe,
				}}
				onAddToTimeline={() => onAdd({ type: "custom", recipe })}
				aspectRatio={1}
				containerClassName="w-full"
			/>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						variant="secondary"
						size="icon"
						aria-label={`Opções de ${recipe.name}`}
						className="absolute top-1.5 right-1.5 size-6 opacity-0 group-focus-within/mine:opacity-100 group-hover/mine:opacity-100 data-[state=open]:opacity-100"
					>
						<Ellipsis className="size-3.5" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					<DropdownMenuItem
						icon={<Pencil />}
						onClick={() => openTransitionEditor({ recipe })}
					>
						Editar
					</DropdownMenuItem>
					<DropdownMenuItem
						icon={<Copy />}
						onClick={() => void duplicate({ recipe })}
					>
						Duplicar
					</DropdownMenuItem>
					<DropdownMenuItem
						variant="destructive"
						icon={<Trash2 />}
						onClick={() => void remove(item)}
					>
						Excluir
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}
