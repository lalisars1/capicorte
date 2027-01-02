"use client";

import { Blend, Pencil, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { useEditor } from "@/editor/use-editor";
import { transitionMixer } from "@/services/renderer/transition-mixer";
import { timelineTimeToPixels, type VideoTrack } from "@/timeline";
import {
	CLIP_PICTURE_HEIGHT_PX,
	TIMELINE_TRACK_HEIGHTS_PX,
} from "@/timeline/components/layout";
import {
	clampTransitionDuration,
	findCuts,
	findTransitions,
	getTransitionName,
	isMixTransition,
	MIN_TRANSITION_DURATION,
	TRANSITION_GROUPS,
	type ActiveTransition,
	type TransitionChoice,
} from "@/transitions";
import { applyTransition } from "@/transitions/actions";
import {
	openTransitionEditor,
	useMyTransitionsStore,
} from "@/transitions/custom/store";
import { cn } from "@/utils/ui";
import { TICKS_PER_SECOND } from "@/wasm";

const MARKER_HEIGHT_PX = 22;
const MARKER_MIN_WIDTH_PX = 24;
// Over the picture, so the sound layer below stays free
const MARKER_TOP_PX = (CLIP_PICTURE_HEIGHT_PX - MARKER_HEIGHT_PX) / 2;
const DURATION_STEP = TICKS_PER_SECOND / 20;

function formatSeconds({ duration }: { duration: number }): string {
	return (duration / TICKS_PER_SECOND).toLocaleString("pt-BR", {
		maximumFractionDigits: 2,
	});
}

export function TransitionMarkers({
	track,
	zoomLevel,
	dropElementId,
}: {
	track: VideoTrack;
	zoomLevel: number;
	/** The clip whose start would receive the transition being dragged. */
	dropElementId: string | null;
}) {
	const transitions = useMemo(
		() => findTransitions({ elements: track.elements }),
		[track.elements],
	);
	const dropCut = dropElementId
		? findCuts({ elements: track.elements }).find(
				({ incoming }) => incoming.id === dropElementId,
			)
		: undefined;

	return (
		<>
			{transitions.map((transition) => (
				<TransitionMarker
					key={transition.incoming.id}
					transition={transition}
					trackId={track.id}
					zoomLevel={zoomLevel}
				/>
			))}
			{dropCut && (
				<div
					data-transition-drop=""
					className="bg-primary ring-primary/40 pointer-events-none absolute top-0 z-20 w-1 -translate-x-1/2 rounded-full ring-4"
					style={{
						left: timelineTimeToPixels({ time: dropCut.time, zoomLevel }),
						height: TIMELINE_TRACK_HEIGHTS_PX.video,
					}}
				/>
			)}
		</>
	);
}

function TransitionMarker({
	transition,
	trackId,
	zoomLevel,
}: {
	transition: ActiveTransition;
	trackId: string;
	zoomLevel: number;
}) {
	const editor = useEditor();
	const [isOpen, setIsOpen] = useState(false);
	/** Set while the duration is being dragged, before it is saved. */
	const [draft, setDraft] = useState<number | null>(null);
	const { type, recipe, time, incoming, maxDuration } = transition;
	const myTransitions = useMyTransitionsStore((state) => state.items);
	const duration = draft ?? transition.duration;
	const width = Math.max(
		timelineTimeToPixels({ time: duration, zoomLevel }),
		MARKER_MIN_WIDTH_PX,
	);
	const name = getTransitionName({ type, recipe });

	// Otherwise the first time it plays would stutter
	useEffect(() => {
		if (isMixTransition(type)) void transitionMixer.prepare({ type });
	}, [type]);

	const saveDuration = (value: number) => {
		setDraft(null);
		const next = clampTransitionDuration({ duration: value, maxDuration });
		if (next === transition.duration) return;
		editor.timeline.updateElements({
			updates: [
				{
					trackId,
					elementId: incoming.id,
					patch: {
						transitionIn: { type, ...(recipe && { recipe }), duration: next },
					},
				},
			],
		});
	};

	const change = (choice: TransitionChoice) =>
		applyTransition({
			editor,
			targets: [{ trackId, cut: transition }],
			...choice,
		});

	const groups: Array<{
		name: string;
		items: ReadonlyArray<TransitionChoice & { name: string }>;
	}> = [
		...(myTransitions.length > 0
			? [
					{
						name: "Minhas transições",
						items: myTransitions.map((item) => ({
							type: "custom" as const,
							name: item.recipe.name,
							recipe: item.recipe,
						})),
					},
				]
			: []),
		...TRANSITION_GROUPS,
	];
	const isCurrent = (choice: TransitionChoice) =>
		choice.type === type && choice.recipe?.id === recipe?.id;

	const remove = () => {
		setIsOpen(false);
		editor.timeline.updateElements({
			updates: [
				{
					trackId,
					elementId: incoming.id,
					patch: { transitionIn: undefined },
				},
			],
		});
	};

	const startResize = ({
		event,
		direction,
	}: {
		event: React.PointerEvent<HTMLElement>;
		direction: 1 | -1;
	}) => {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		const handle = event.currentTarget;
		const startX = event.clientX;
		const startDuration = transition.duration;
		const ticksPerPixel = 1 / timelineTimeToPixels({ time: 1, zoomLevel });
		let next: number = startDuration;
		handle.setPointerCapture(event.pointerId);

		const onMove = (move: PointerEvent) => {
			// The middle stays on the cut, so each side moves half of the change
			const change = (move.clientX - startX) * direction * 2 * ticksPerPixel;
			next = clampTransitionDuration({
				duration:
					Math.round((startDuration + change) / DURATION_STEP) * DURATION_STEP,
				maxDuration,
			});
			setDraft(next);
		};
		const finish = ({ isSaved }: { isSaved: boolean }) => {
			handle.removeEventListener("pointermove", onMove);
			handle.removeEventListener("pointerup", onUp);
			handle.removeEventListener("pointercancel", onCancel);
			if (isSaved) saveDuration(next);
			else setDraft(null);
		};
		const onUp = () => finish({ isSaved: true });
		const onCancel = () => finish({ isSaved: false });
		handle.addEventListener("pointermove", onMove);
		handle.addEventListener("pointerup", onUp);
		handle.addEventListener("pointercancel", onCancel);
	};

	return (
		<Popover open={isOpen} onOpenChange={setIsOpen}>
			<div
				data-transition={type}
				className={cn(
					"bg-background/90 text-foreground absolute z-20 flex -translate-x-1/2 items-center rounded-md border shadow-sm",
					(isOpen || draft !== null) && "border-primary ring-primary ring-1",
				)}
				style={{
					left: timelineTimeToPixels({ time, zoomLevel }),
					top: MARKER_TOP_PX,
					width,
					height: MARKER_HEIGHT_PX,
				}}
			>
				<PopoverTrigger asChild>
					<button
						type="button"
						aria-label={`Transição ${name}, ${formatSeconds({ duration })} segundos`}
						title={`${name} (${formatSeconds({ duration })} s)`}
						className="flex size-full cursor-pointer items-center justify-center gap-1 overflow-hidden px-1 text-[0.65rem] whitespace-nowrap"
						onMouseDown={(event) => event.stopPropagation()}
					>
						<Blend className="size-3.5 shrink-0" />
						{(width > 90 || draft !== null) && (
							<span>
								{width > 90 && `${name} · `}
								{formatSeconds({ duration })} s
							</span>
						)}
					</button>
				</PopoverTrigger>
				{([-1, 1] as const).map((direction) => (
					<div
						key={direction}
						data-transition-handle={direction}
						className={cn(
							"hover:bg-primary/60 absolute inset-y-0 w-1.5 cursor-ew-resize touch-none",
							direction === -1 ? "left-0 rounded-l-md" : "right-0 rounded-r-md",
						)}
						onMouseDown={(event) => event.stopPropagation()}
						onPointerDown={(event) => startResize({ event, direction })}
					/>
				))}
			</div>
			<PopoverContent
				className="flex w-64 flex-col gap-3 p-3"
				onKeyDown={(event) => {
					const isTyping = event.target instanceof HTMLInputElement;
					if (!isTyping && (event.key === "Delete" || event.key === "Backspace")) {
						remove();
					}
				}}
			>
				<div className="-mx-1 flex max-h-56 flex-col gap-2 overflow-y-auto px-1">
					{groups.map((group) => (
						<section key={group.name} aria-label={group.name}>
							<h3 className="text-muted-foreground pb-1 text-xs">
								{group.name}
							</h3>
							<div className="grid grid-cols-2 gap-1">
								{group.items.map((option) => (
									<Button
										key={option.recipe?.id ?? option.type}
										ref={(button) => {
											if (isCurrent(option)) {
												button?.scrollIntoView({ block: "nearest" });
											}
										}}
										size="sm"
										variant={isCurrent(option) ? "secondary" : "ghost"}
										aria-pressed={isCurrent(option)}
										title={option.name}
										className="min-w-0 justify-start"
										onClick={() =>
											change({ type: option.type, recipe: option.recipe })
										}
									>
										<span className="truncate">{option.name}</span>
									</Button>
								))}
							</div>
						</section>
					))}
				</div>
				<div className="flex items-center gap-3">
					<Slider
						aria-label="Duração da transição"
						min={MIN_TRANSITION_DURATION}
						max={Math.max(maxDuration, MIN_TRANSITION_DURATION + 1)}
						step={DURATION_STEP}
						value={[duration]}
						onValueChange={([value]) => setDraft(value)}
						onValueCommit={([value]) => saveDuration(value)}
					/>
					<DurationInput
						key={duration}
						duration={duration}
						onSave={saveDuration}
					/>
				</div>
				<p className="text-muted-foreground text-xs">
					Máximo neste corte: {formatSeconds({ duration: maxDuration })} s.
				</p>
				{recipe && (
					<Button
						variant="outline"
						size="sm"
						onClick={() => {
							setIsOpen(false);
							openTransitionEditor({
								recipe,
								onSaved: (saved) => change({ type: "custom", recipe: saved }),
							});
						}}
					>
						<Pencil className="size-3.5" />
						Editar transição
					</Button>
				)}
				<Button variant="outline" size="sm" onClick={remove}>
					<Trash2 className="size-3.5" />
					Remover transição
				</Button>
			</PopoverContent>
		</Popover>
	);
}

function DurationInput({
	duration,
	onSave,
}: {
	duration: number;
	onSave: (duration: number) => void;
}) {
	const [text, setText] = useState(formatSeconds({ duration }));

	const save = () => {
		const seconds = Number(text.replace(",", "."));
		if (text.trim() === "" || !Number.isFinite(seconds)) {
			setText(formatSeconds({ duration }));
			return;
		}
		onSave(seconds * TICKS_PER_SECOND);
	};

	return (
		<div className="flex shrink-0 items-center gap-1 text-xs">
			<Input
				size="xs"
				inputMode="decimal"
				aria-label="Duração em segundos"
				className="w-14 px-2"
				value={text}
				onChange={(event) => setText(event.target.value)}
				onBlur={save}
				onKeyDown={(event) => {
					if (event.key === "Enter") save();
				}}
			/>
			s
		</div>
	);
}
