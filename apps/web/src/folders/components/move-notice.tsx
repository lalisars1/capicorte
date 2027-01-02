"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { invokeFolders } from "../store";

const PROBLEMS: Record<string, string> = {
	full: "Não há espaço na pasta escolhida.",
	busy: "Outra janela do Capicorte estava aberta.",
};

/** Tells how the move of the projects went, when the app opens after it. */
export function MoveNotice() {
	useEffect(() => {
		invokeFolders<string | null>("outcome")
			.then((outcome) => {
				if (!outcome) return;
				if (outcome === "moved") {
					toast.success("Seus projetos estão na nova pasta", { duration: 8000 });
					return;
				}
				toast.error("Não foi possível trocar a pasta dos projetos", {
					description: `${PROBLEMS[outcome] ?? "Algo deu errado na cópia."} Eles continuam onde estavam.`,
					duration: 12_000,
				});
			})
			.catch(() => {});
	}, []);

	return null;
}
