"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { EditorCore } from "@/core";
import { isDriveBusy } from "./close-question";
import { savePendingEdits } from "./title-bar";

const CHECK_DELAY_MS = 3000;
const TOAST_ID = "app-update";

async function installUpdate({ version }: { version: string }): Promise<void> {
	const core = window.__TAURI__?.core;
	if (!core) return;
	if (EditorCore.getInstance().project.getExportState().isExporting) {
		offerUpdate({ version, description: "Espere a exportação terminar." });
		return;
	}
	if (isDriveBusy()) {
		offerUpdate({ version, description: "Espere o Google Drive terminar." });
		return;
	}
	toast.loading("Baixando a atualização...", {
		id: TOAST_ID,
		description: "O Capicorte vai fechar e abrir de novo sozinho.",
		duration: Number.POSITIVE_INFINITY,
		action: undefined,
		cancel: undefined,
	});
	try {
		await savePendingEdits();
		await core.invoke("install_update");
	} catch {
		toast.error("Não foi possível atualizar", {
			id: TOAST_ID,
			description: "O app continua na versão atual. Tente de novo mais tarde.",
			duration: 8000,
		});
	}
}

function offerUpdate({
	version,
	description = "Seus projetos são mantidos.",
}: {
	version: string;
	description?: string;
}): void {
	toast(`Capicorte ${version} disponível`, {
		id: TOAST_ID,
		description,
		duration: Number.POSITIVE_INFINITY,
		action: {
			label: "Atualizar",
			onClick: (event) => {
				// Keeps the notice open, to show the progress in it
				event.preventDefault();
				void installUpdate({ version });
			},
		},
		cancel: { label: "Depois", onClick: () => {} },
	});
}

/** Looks for a new version when the app opens. Being offline is not an error. */
export function UpdateNotice() {
	useEffect(() => {
		const timer = setTimeout(async () => {
			try {
				const version =
					await window.__TAURI__?.core.invoke<string | null>("check_update");
				if (version) offerUpdate({ version });
			} catch {
				// Tried again the next time the app opens
			}
		}, CHECK_DELAY_MS);
		return () => clearTimeout(timer);
	}, []);

	return null;
}
