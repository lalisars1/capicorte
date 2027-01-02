"use client";

import { useEffect } from "react";
import { removeUnfinishedProjects } from "../unfinished";

/** Frees the space of downloads that stopped because the app closed. */
export function UnfinishedProjects() {
	useEffect(() => {
		void removeUnfinishedProjects().catch((error) =>
			console.warn("Could not remove unfinished projects:", error),
		);
	}, []);
	return null;
}
