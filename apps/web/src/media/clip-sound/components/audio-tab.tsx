"use client";

import { Undo2, WandSparkles } from "lucide-react";
import { ElementParamsTab } from "@/components/editor/panels/properties/components/element-params-tab";
import {
	Section,
	SectionContent,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useEditor } from "@/editor/use-editor";
import type { ParamValues } from "@/params";
import type { AudioCapableElement } from "@/timeline/audio-state";
import { useClipSoundProgress } from "../cache";
import { BETTER_VOICE, ORIGINAL_SOUND, readClipSound } from "../settings";

const VOLUME_KEYS = ["volume", "muted", "fade.in", "fade.out"] as const;
const IMPROVE_KEYS = [
	"sound.denoise",
	"sound.denoiseAmount",
	"sound.voice",
	"sound.normalize",
] as const;
const TONE_KEYS = [
	"sound.bass",
	"sound.treble",
	"sound.pitch",
	"sound.effect",
] as const;

/** Everything about the sound of a clip. The file itself never changes. */
export function AudioTab({
	element,
	trackId,
}: {
	element: AudioCapableElement;
	trackId: string;
}) {
	const editor = useEditor();
	const progress = useClipSoundProgress((state) => state.progress[element.id]);
	const isChanged = readClipSound({ params: element.params }) !== null;

	const apply = (values: ParamValues) =>
		editor.timeline.updateElements({
			updates: [
				{
					trackId,
					elementId: element.id,
					patch: { params: { ...element.params, ...values } },
				},
			],
		});
	const fields = (key: string, paramKeys: readonly string[]) => (
		<ElementParamsTab
			element={element}
			trackId={trackId}
			paramKeys={paramKeys}
			sectionKey={key}
		/>
	);

	return (
		<>
			<Section sectionKey={`${element.id}:audio-actions`}>
				<SectionContent className="flex flex-col gap-2 pt-4">
					<Button
						variant="secondary"
						onClick={() => apply(BETTER_VOICE)}
						className="w-full"
					>
						<WandSparkles />
						Melhorar voz automaticamente
					</Button>
					{isChanged && (
						<Button
							variant="ghost"
							onClick={() => apply(ORIGINAL_SOUND)}
							className="w-full"
						>
							<Undo2 />
							Voltar ao som original
						</Button>
					)}
					{progress !== undefined && (
						<div className="flex flex-col gap-1.5" role="status">
							<span className="text-muted-foreground text-xs">
								Preparando o som... {Math.round(progress * 100)}%
							</span>
							<Progress value={progress * 100} className="h-1" />
						</div>
					)}
				</SectionContent>
			</Section>
			{fields("audio", VOLUME_KEYS)}
			<GroupTitle>Melhorias</GroupTitle>
			{fields("audio-improve", IMPROVE_KEYS)}
			<GroupTitle>Tom e efeitos</GroupTitle>
			{fields("audio-tone", TONE_KEYS)}
		</>
	);
}

function GroupTitle({ children }: { children: string }) {
	return (
		<Section showBottomBorder={false}>
			<SectionHeader className="-mb-3">
				<SectionTitle className="text-foreground">{children}</SectionTitle>
			</SectionHeader>
		</Section>
	);
}
