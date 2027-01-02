"use client";

import { useEffect } from "react";
import { Folder } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isLinux } from "@/site/desktop";
import {
	changeExportsFolder,
	getExportsLabel,
	refreshFolders,
	useFoldersStore,
} from "../store";

export function FolderPath({ path }: { path: string }) {
	return (
		<div className="bg-accent flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2.5">
			<Folder className="text-muted-foreground size-3.5 shrink-0" />
			<span className="min-w-0 flex-1 truncate text-xs" title={path}>
				{path}
			</span>
		</div>
	);
}

/** Where the exported videos go, and a button to change that. */
export function ExportsFolder() {
	const status = useFoldersStore((state) => state.status);
	useEffect(() => void refreshFolders(), []);

	return (
		<div className="flex items-center gap-1.5">
			<FolderPath path={getExportsLabel({ status })} />
			{!isLinux() && (
				<Button
					variant="secondary"
					size="sm"
					className="h-8"
					aria-label="Trocar a pasta dos vídeos"
					onClick={() => void changeExportsFolder()}
				>
					Trocar
				</Button>
			)}
		</div>
	);
}
