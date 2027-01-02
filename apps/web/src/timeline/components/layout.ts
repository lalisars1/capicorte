import type { TrackType } from "@/timeline";

/** Sound layer under the picture of a video that has audio. */
export const CLIP_AUDIO_HEIGHT_PX = 32;
export const CLIP_PICTURE_HEIGHT_PX = 52;

export const TIMELINE_TRACK_HEIGHTS_PX: Record<TrackType, number> = {
	video: CLIP_PICTURE_HEIGHT_PX + CLIP_AUDIO_HEIGHT_PX,
	text: 30,
	audio: 50,
	graphic: 30,
	effect: 30,
} as const;

export const KEYFRAME_LANE_HEIGHT_PX = 20;
export const KEYFRAME_DIAMOND_SIZE_PX = 14;
export const EXPANDED_GROUP_HEADER_HEIGHT_PX = 18;

export const TIMELINE_TRACK_GAP_PX = 6;
export const TIMELINE_TRACK_LABELS_COLUMN_WIDTH_PX = 112;
export const TIMELINE_RULER_HEIGHT_PX = 22;
export const TIMELINE_BOOKMARK_ROW_HEIGHT_PX = 16;
export const TIMELINE_SCROLLBAR_SIZE_PX = 10;
export const TIMELINE_CONTENT_TOP_PADDING_PX = 2;
