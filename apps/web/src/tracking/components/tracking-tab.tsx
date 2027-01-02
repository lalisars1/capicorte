"use client";

import { useEffect } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { CenterFocusIcon } from "@hugeicons/core-free-icons";
import { useElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import {
	Section,
	SectionContent,
	SectionField,
	SectionFields,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { useEditor } from "@/editor/use-editor";
import {
	adjustFollowing,
	cancelMarking,
	cancelTracking,
	type FollowingElement,
	hasMotion,
	removeMotion,
	startMarking,
	useTrackingStore,
} from "@/tracking/store";

export function TrackingTab({
	element,
	trackId,
}: {
	element: FollowingElement;
	trackId: string;
}) {
	const editor = useEditor();
	const { phase, target, progress, message, smoothness, followSize } =
		useTrackingStore();
	const { isPlayheadWithinElementRange } = useElementPlayhead({
		startTime: element.startTime,
		duration: element.duration,
	});
	const clip = { trackId, elementId: element.id };
	const isMarking = phase === "marking";
	const isTracking = phase === "tracking";
	const isOwn = target?.elementId === element.id;

	// Leaving the tab or choosing another clip gives the preview back
	useEffect(() => {
		const { id } = element;
		return () => {
			if (useTrackingStore.getState().target?.elementId === id) cancelMarking();
		};
	}, [element.id]);

	return (
		<Section sectionKey={`${element.id}:tracking`}>
			<SectionHeader>
				<SectionTitle>Seguir objeto</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields>
					<p className="text-muted-foreground text-xs leading-relaxed">
						Pare no momento em que o objeto aparece, coloque este clipe onde
						quiser perto dele e marque o objeto no vídeo. Ele segue dali em
						diante.
					</p>
					{isTracking && isOwn ? (
						<div className="flex flex-col gap-2.5">
							<Progress
								value={progress * 100}
								aria-label="Analisando o vídeo"
							/>
							<div className="flex items-center justify-between">
								<span className="text-muted-foreground text-xs">
									Analisando o vídeo… {Math.round(progress * 100)}%
								</span>
								<Button variant="outline" size="sm" onClick={cancelTracking}>
									Cancelar
								</Button>
							</div>
						</div>
					) : (
						<Button
							variant={isMarking ? "outline" : "default"}
							disabled={isTracking || !isPlayheadWithinElementRange}
							onClick={() =>
								isMarking
									? cancelMarking()
									: startMarking({ editor, target: clip })
							}
						>
							<HugeiconsIcon icon={CenterFocusIcon} size={16} />
							{isMarking ? "Cancelar marcação" : "Marcar objeto"}
						</Button>
					)}
					{!isPlayheadWithinElementRange && (
						<p className="text-muted-foreground text-xs">
							Leve a agulha da linha do tempo para cima deste clipe.
						</p>
					)}
					{message?.elementId === element.id && (
						<p className="text-xs leading-relaxed" role="status">
							{message.text}
						</p>
					)}
					<SectionField label="Suavidade">
						<div className="flex items-center gap-3">
							<Slider
								aria-label="Suavidade"
								min={0}
								max={100}
								step={1}
								value={[smoothness]}
								disabled={isTracking}
								onValueChange={([next]) =>
									adjustFollowing({
										editor,
										target: clip,
										settings: { smoothness: next },
										isFinal: false,
									})
								}
								onValueCommit={([next]) =>
									adjustFollowing({
										editor,
										target: clip,
										settings: { smoothness: next },
										isFinal: true,
									})
								}
							/>
							<span className="w-7 text-right text-sm tabular-nums">
								{smoothness}
							</span>
						</div>
					</SectionField>
					<div className="flex items-center justify-between">
						<span className="text-sm">Acompanhar o tamanho</span>
						<Switch
							aria-label="Acompanhar o tamanho"
							checked={followSize}
							disabled={isTracking}
							onCheckedChange={(checked) =>
								adjustFollowing({
									editor,
									target: clip,
									settings: { followSize: checked },
									isFinal: true,
								})
							}
						/>
					</div>
					{hasMotion({ element }) && !isTracking && (
						<Button
							variant="outline"
							onClick={() => removeMotion({ editor, target: clip })}
						>
							Tirar o movimento
						</Button>
					)}
				</SectionFields>
			</SectionContent>
		</Section>
	);
}
