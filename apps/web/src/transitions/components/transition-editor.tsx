"use client";

import { ImagePlus } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { PropertyParamField } from "@/components/editor/panels/properties/components/property-param-field";
import { SectionField } from "@/components/section";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useEditor } from "@/editor/use-editor";
import type { ParamDefinition } from "@/params";
import { transitionMixer } from "@/services/renderer/transition-mixer";
import { videoCache } from "@/services/video-cache/service";
import { findOverlayFile, saveLibraryFile } from "@/transitions/custom/files";
import {
	buildRecipePicture,
	loadRecipePicture,
} from "@/transitions/custom/picture";
import {
	MAX_RECIPE_NAME_LENGTH,
	RECIPE_DIRECTIONS,
	RECIPE_MODELS,
	RECIPE_MOVES,
	RECIPE_RHYTHMS,
	RECIPE_SWAPS,
	readRecipe,
	type TransitionRecipe,
} from "@/transitions/custom/recipe";
import {
	keepNewerTransition,
	loadMyTransitions,
	saveMyTransition,
	useMyTransitionsStore,
} from "@/transitions/custom/store";
import { generateUUID } from "@/utils/id";
import { drawPreview, playPreview } from "./mix-preview";
import { OverlayField } from "./overlay-field";

type RecipeKey = Exclude<
	keyof TransitionRecipe,
	"id" | "name" | "picture" | "overlay"
>;
type Field = ParamDefinition<RecipeKey>;

const amount = ({ key, label }: { key: RecipeKey; label: string }): Field => ({
	key,
	label,
	type: "number",
	default: 0,
	min: 0,
	max: 100,
	step: 1,
	displayMultiplier: 100,
});

const choice = ({
	key,
	label,
	options,
}: {
	key: RecipeKey;
	label: string;
	options: ReadonlyArray<{ value: string; name: string }>;
}): Field => ({
	key,
	label,
	type: "select",
	default: options[0].value,
	options: options.map(({ value, name }) => ({ value, label: name })),
});

/** Only what changes something with the other choices. */
function getFields({
	recipe: { move, swap, flash, overlay },
}: {
	recipe: TransitionRecipe;
}): Record<"move" | "swap" | "overlay" | "effects" | "rhythm", Field[]> {
	const direction = choice({
		key: "direction",
		label: "Direção",
		options:
			move === "spin" ? RECIPE_DIRECTIONS.slice(0, 2) : RECIPE_DIRECTIONS,
	});
	const isMoveDirected = move === "slide" || move === "spin";
	const isDirected = isMoveDirected || swap === "wipe";
	return {
		move: [
			choice({ key: "move", label: "Movimento", options: RECIPE_MOVES }),
			...(isMoveDirected ? [direction] : []),
			...(move !== "none" ? [amount({ key: "strength", label: "Força" })] : []),
		],
		swap: [
			choice({
				key: "swap",
				label: "Como a imagem troca",
				options: RECIPE_SWAPS,
			}),
			...(swap === "wipe" && !isMoveDirected ? [direction] : []),
			...(swap !== "dissolve" && swap !== "cut"
				? [amount({ key: "softness", label: "Borda suave" })]
				: []),
			...(swap === "circle" || swap === "picture"
				? [
						{
							key: "isReversed" as const,
							label:
								swap === "circle"
									? "Fechar em vez de abrir"
									: "Começar pelas partes claras",
							type: "boolean" as const,
							default: false,
						},
					]
				: []),
		],
		overlay: overlay?.entrance === "slide" && !isDirected ? [direction] : [],
		effects: [
			amount({ key: "blur", label: "Desfoque" }),
			amount({ key: "flash", label: "Clarão" }),
			...(flash > 0
				? [
						{
							key: "flashColor" as const,
							label: "Cor do clarão",
							type: "color" as const,
							default: "#ffffff",
						},
					]
				: []),
			amount({ key: "glitch", label: "Falha digital" }),
			amount({ key: "split", label: "Separação de cores" }),
		],
		rhythm: [choice({ key: "rhythm", label: "Ritmo", options: RECIPE_RHYTHMS })],
	};
}

/** Opened by `openTransitionEditor`, from wherever it is needed. */
export function TransitionEditor() {
	const draft = useMyTransitionsStore((state) => state.draft);
	const close = () => useMyTransitionsStore.setState({ draft: null });

	useEffect(() => {
		void loadMyTransitions();
	}, []);

	return (
		<Dialog
			open={draft !== null}
			onOpenChange={(isOpen) => {
				if (!isOpen) close();
			}}
		>
			{draft && (
				<DialogContent className="max-w-4xl grid-cols-1 gap-0">
					<EditorForm
						original={draft.recipe}
						onSaved={(recipe) => {
							draft.onSaved?.(recipe);
							close();
						}}
						onCancel={close}
					/>
				</DialogContent>
			)}
		</Dialog>
	);
}

function createRecipe({
	model,
	id,
	name,
}: {
	model: (typeof RECIPE_MODELS)[number];
	id: string;
	name: string;
}): TransitionRecipe {
	return { ...model.values, id, name };
}

function EditorForm({
	original,
	onSaved,
	onCancel,
}: {
	original: TransitionRecipe | null;
	onSaved: (recipe: TransitionRecipe) => void;
	onCancel: () => void;
}) {
	const [recipe, setRecipe] = useState<TransitionRecipe>(
		() =>
			original ??
			createRecipe({
				model: RECIPE_MODELS[0],
				id: generateUUID(),
				name: `Minha transição ${useMyTransitionsStore.getState().items.length + 1}`,
			}),
	);
	const editor = useEditor();
	const [overlayFile, setOverlayFile] = useState<File | null>(null);
	const [modelName, setModelName] = useState<string>(RECIPE_MODELS[0].name);
	const [isSaving, setIsSaving] = useState(false);
	const fields = getFields({ recipe });
	const hasName = recipe.name.trim() !== "";

	const originalFileId = original?.overlay?.fileId;
	useEffect(() => {
		if (!originalFileId) return;
		let isMounted = true;
		void findOverlayFile({ editor, fileId: originalFileId }).then((file) => {
			// Another one may have been picked meanwhile
			if (isMounted) setOverlayFile((current) => current ?? file);
		});
		return () => {
			isMounted = false;
		};
	}, [editor, originalFileId]);

	const change = (values: Partial<TransitionRecipe>) => {
		setRecipe((current) => {
			const next = { ...current, ...values };
			// A spin only goes to one of two sides
			if (next.move === "spin" && next.direction === "up") {
				next.direction = "left";
			}
			if (next.move === "spin" && next.direction === "down") {
				next.direction = "right";
			}
			return next;
		});
	};

	const save = async () => {
		// Takes the same way as one that comes from a file
		const edited = readRecipe({ ...recipe });
		if (!edited) return;
		setIsSaving(true);
		try {
			await loadMyTransitions();
			const ready = keepNewerTransition({
				recipe: edited,
				original,
				items: useMyTransitionsStore.getState().items,
				newId: generateUUID(),
			});
			if (ready.overlay && overlayFile) {
				await saveLibraryFile({
					fileId: ready.overlay.fileId,
					file: overlayFile,
				});
			}
			await saveMyTransition({ recipe: ready });
			toast.success("Transição salva", {
				description:
					ready.id === edited.id
						? `"${ready.name}" está em Minhas transições`
						: `A de Minhas transições tinha mudado e continua lá. Esta foi salva como "${ready.name}"`,
			});
			onSaved(ready);
		} catch (error) {
			console.error("Could not save the transition:", error);
			toast.error(
				error instanceof Error && error.message === "space"
					? "Não há espaço neste computador para o arquivo da transição"
					: "Não foi possível salvar a transição",
			);
			setIsSaving(false);
		}
	};

	const renderFields = (list: Field[]) =>
		list.map((field) => (
			<PropertyParamField
				key={field.key}
				param={field}
				value={recipe[field.key]}
				onPreview={(value) =>
					change({
						[field.key]:
							// The picker may add transparency at the end
							field.type === "color" ? String(value).slice(0, 7) : value,
					})
				}
				onCommit={() => {}}
			/>
		));

	return (
		<form
			className="contents"
			onSubmit={(event) => {
				event.preventDefault();
				if (hasName && !isSaving) void save();
			}}
		>
			<DialogHeader>
				<DialogTitle>
					{original ? "Editar transição" : "Criar transição"}
				</DialogTitle>
				<DialogDescription>
					{original
						? "Os clipes que já usam esta transição continuam como estão."
						: "Comece de um modelo e mude o que quiser. A prévia acompanha."}
				</DialogDescription>
			</DialogHeader>
			<div className="grid min-h-0 grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
				<div className="flex min-w-0 flex-col gap-4 p-6">
					<LivePreview recipe={recipe} overlayFile={overlayFile} />
					{!original && (
						<fieldset className="flex flex-col gap-2">
							<legend className="pb-2 text-xs font-medium">Modelos</legend>
							<div className="flex flex-wrap gap-1.5">
								{RECIPE_MODELS.map((model) => (
									<Button
										key={model.name}
										type="button"
										size="sm"
										variant={model.name === modelName ? "secondary" : "outline"}
										aria-pressed={model.name === modelName}
										onClick={() => {
											setModelName(model.name);
											setRecipe(({ id, name, overlay }) => ({
												...createRecipe({ model, id, name }),
												...(overlay && { overlay }),
											}));
										}}
									>
										{model.name}
									</Button>
								))}
							</div>
						</fieldset>
					)}
					<SectionField label="Nome">
						<Input
							aria-label="Nome da transição"
							value={recipe.name}
							maxLength={MAX_RECIPE_NAME_LENGTH}
							onChange={(event) => change({ name: event.target.value })}
						/>
					</SectionField>
				</div>
				<div className="flex max-h-[60vh] min-w-0 flex-col overflow-y-auto border-l">
					<Group name="Movimento">{renderFields(fields.move)}</Group>
					<Group name="Troca da imagem">
						{renderFields(fields.swap)}
						{recipe.swap === "picture" && (
							<PictureField
								picture={recipe.picture}
								isReversed={recipe.isReversed}
								onChange={(picture) => change({ picture })}
							/>
						)}
					</Group>
					<Group name="Imagem ou vídeo por cima">
						<OverlayField
							overlay={recipe.overlay}
							file={overlayFile}
							onPick={({ overlay, file }) => {
								setOverlayFile(file);
								change({
									overlay,
									// Behind something that covers the canvas, a plain cut is enough
									...(!recipe.overlay &&
										recipe.swap === "dissolve" &&
										recipe.move === "none" && { swap: "cut" }),
								});
							}}
							onChange={(values) =>
								setRecipe((current) =>
									current.overlay
										? { ...current, overlay: { ...current.overlay, ...values } }
										: current,
								)
							}
							onRemove={() => {
								setOverlayFile(null);
								change({
									overlay: undefined,
									...(recipe.swap === "cut" && { swap: "dissolve" }),
								});
							}}
						/>
						{renderFields(fields.overlay)}
					</Group>
					<Group name="Efeitos no meio">{renderFields(fields.effects)}</Group>
					<Group name="Ritmo">{renderFields(fields.rhythm)}</Group>
				</div>
			</div>
			<DialogFooter>
				<Button type="button" variant="outline" onClick={onCancel}>
					Cancelar
				</Button>
				<Button type="submit" disabled={!hasName || isSaving}>
					Salvar transição
				</Button>
			</DialogFooter>
		</form>
	);
}

function Group({ name, children }: { name: string; children: ReactNode }) {
	return (
		<section
			aria-label={name}
			className="flex flex-col gap-4 border-b p-5 last:border-b-0"
		>
			<h3 className="text-sm font-medium">{name}</h3>
			{children}
		</section>
	);
}

function PictureField({
	picture,
	isReversed,
	onChange,
}: {
	picture: string | undefined;
	isReversed: boolean;
	onChange: (picture: string) => void;
}) {
	const inputRef = useRef<HTMLInputElement>(null);

	const pick = async (file: File) => {
		try {
			onChange(await buildRecipePicture({ file }));
		} catch (error) {
			console.warn("Could not use the picture:", error);
			toast.error("Não foi possível abrir essa foto");
		}
	};

	return (
		<div className="flex items-center gap-3">
			<div className="bg-accent flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded">
				{picture ? (
					// biome-ignore lint/performance/noImgElement: it is already in the memory
					<img
						src={picture}
						alt="Foto que define a troca"
						className="size-full object-cover"
					/>
				) : (
					<ImagePlus className="text-muted-foreground size-5" />
				)}
			</div>
			<div className="flex min-w-0 flex-col items-start gap-1.5">
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={() => inputRef.current?.click()}
				>
					{picture ? "Trocar foto" : "Escolher foto"}
				</Button>
				<p className="text-muted-foreground text-xs">
					{isReversed
						? "As partes claras trocam antes das escuras."
						: "As partes escuras trocam antes das claras."}
				</p>
			</div>
			<input
				ref={inputRef}
				type="file"
				accept="image/*"
				aria-label="Foto em preto e branco"
				className="hidden"
				onChange={(event) => {
					const file = event.target.files?.[0];
					event.target.value = "";
					if (file) void pick(file);
				}}
			/>
		</div>
	);
}

/** Repeats all the time, and follows each change without starting over. */
function LivePreview({
	recipe,
	overlayFile,
}: {
	recipe: TransitionRecipe;
	overlayFile: File | null;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const latestRef = useRef({ recipe, overlayFile });
	const previewId = useId();
	const videoKey = `preview-${previewId}-${recipe.overlay?.fileId}`;

	useEffect(() => {
		latestRef.current = { recipe, overlayFile };
		if (recipe.picture) void loadRecipePicture({ picture: recipe.picture });
	}, [recipe, overlayFile]);

	useEffect(
		() => () => videoCache.clearVideo({ mediaId: videoKey }),
		[videoKey],
	);

	useEffect(() => {
		let stopPlaying: (() => void) | null = null;
		let isMounted = true;
		void transitionMixer.prepare({ type: "custom" }).then(() => {
			if (!isMounted) return;
			stopPlaying = playPreview({
				draw: async ({ progress }) => {
					const canvas = canvasRef.current;
					if (!canvas) return;
					const { recipe: latest, overlayFile: file } = latestRef.current;
					await drawPreview({
						canvas,
						type: "custom",
						recipe: latest,
						progress,
						videoKey: `preview-${previewId}-${latest.overlay?.fileId}`,
						overlayFile: file,
					});
				},
			});
		});
		return () => {
			isMounted = false;
			stopPlaying?.();
		};
	}, [previewId]);

	return (
		<canvas
			ref={canvasRef}
			width={640}
			height={360}
			role="img"
			aria-label="Prévia da transição"
			className="bg-accent aspect-video w-full rounded-lg"
		/>
	);
}
