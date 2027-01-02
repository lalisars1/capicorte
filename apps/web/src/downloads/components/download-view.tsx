"use client";

import { YoutubeIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { type ComponentType, useState } from "react";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { YoutubeDownloader } from "@/youtube/components/youtube-downloader";

/** Where media can be downloaded from. A new place only needs a line here. */
const SOURCES: {
	id: string;
	label: string;
	icon: IconSvgElement;
	Downloader: ComponentType;
}[] = [
	{
		id: "youtube",
		label: "YouTube",
		icon: YoutubeIcon,
		Downloader: YoutubeDownloader,
	},
];

export function DownloadView() {
	const [sourceId, setSourceId] = useState(SOURCES[0].id);
	const { Downloader } =
		SOURCES.find(({ id }) => id === sourceId) ?? SOURCES[0];

	return (
		<PanelView hideHeader contentClassName="flex flex-col gap-3 pb-4">
			<Tabs value={sourceId} onValueChange={setSourceId}>
				<TabsList aria-label="Baixar de" className="flex-wrap gap-1">
					{SOURCES.map(({ id, label, icon }) => (
						<TabsTrigger key={id} value={id} className="gap-1.5">
							<HugeiconsIcon icon={icon} className="size-4" />
							{label}
						</TabsTrigger>
					))}
				</TabsList>
			</Tabs>
			<Downloader />
		</PanelView>
	);
}
