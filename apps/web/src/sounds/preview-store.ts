import { create } from "zustand";
import { persist } from "zustand/middleware";

/** How loud the sounds are in the list. Those in the project keep their own. */
export const useSoundPreviewStore = create<{
	/** 0 to 100 */
	volume: number;
	setVolume: (volume: number) => void;
}>()(
	persist(
		(set) => ({
			volume: 100,
			setVolume: (volume) => set({ volume }),
		}),
		{ name: "sound-preview" },
	),
);
