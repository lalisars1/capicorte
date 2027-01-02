import type { TrackType } from "@/timeline";

export const TIMELINE_AUDIO_WAVEFORM_COLOR = "rgba(255, 255, 255, 0.7)";

export const TIMELINE_TRACK_THEME: Record<
	TrackType,
	{
		elementClassName: string;
		/** The icon of the track, in the column of labels. */
		iconClassName: string;
		waveformColor?: string;
	}
> = {
	video: {
		elementClassName: "bg-linear-to-b from-[#45546e] to-[#36435a]",
		iconClassName: "bg-[#64748b]/20 text-[#52627a] dark:text-[#a5b4cc]",
	},
	text: {
		elementClassName: "bg-linear-to-b from-[#6a5ae0] to-[#5445c4]",
		iconClassName: "bg-[#6a5ae0]/20 text-[#5445c4] dark:text-[#aba1ff]",
	},
	audio: {
		elementClassName: "bg-linear-to-b from-[#0c7f69] to-[#0a6956]",
		iconClassName: "bg-[#0c9a7e]/20 text-[#0a6956] dark:text-[#4fd1b5]",
		waveformColor: TIMELINE_AUDIO_WAVEFORM_COLOR,
	},
	graphic: {
		elementClassName: "bg-linear-to-b from-[#cf3a79] to-[#b02a64]",
		iconClassName: "bg-[#cf3a79]/20 text-[#b02a64] dark:text-[#ff8fbd]",
	},
	effect: {
		elementClassName: "bg-linear-to-b from-[#b35f0a] to-[#984d06]",
		iconClassName: "bg-[#d97a16]/20 text-[#984d06] dark:text-[#ffb35c]",
	},
} as const;

export const TRACK_ROW_CLASS = "bg-foreground/[0.04]";
export const SELECTED_TRACK_ROW_CLASS = "bg-foreground/[0.09]";
/** Drawn with a shadow, so it does not change the height of the row. */
export const TIMELINE_HEADER_CLASS =
	"bg-foreground/[0.03] shadow-[inset_0_-1px_0_var(--border)]";
export const DEFAULT_TIMELINE_BOOKMARK_COLOR = "#009dff";

export function getTimelineElementClassName({
	type,
}: {
	type: TrackType;
}): string {
	return TIMELINE_TRACK_THEME[type].elementClassName.trim();
}
