"use client";

import { Bot } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { EditorCore } from "@/core";
import { cn } from "@/utils/ui";
import { mcpApi } from "../api";
import { useMcpStore } from "../store";
import { runTool } from "../tools";

function useMcpCalls() {
	const router = useRouter();
	useEffect(() => {
		if (!window.__TAURI__) return;
		// One at a time, in the order they came
		let queue = Promise.resolve();
		let waiting = 0;
		void mcpApi.listen({
			onMessage: (message) => {
				if (message.kind === "clients") {
					useMcpStore.setState({ clients: message.names });
					return;
				}
				const { id, tool, arguments: values } = message;
				waiting++;
				useMcpStore.setState({ isWorking: true });
				queue = queue
					.then(() =>
						runTool({
							editor: EditorCore.getInstance(),
							navigate: (path) => router.push(path),
							tool,
							values,
						}),
					)
					.then((answer) => mcpApi.answer({ id, answer }))
					.catch((error) => console.error("Could not answer the AI:", error))
					.finally(() => {
						waiting--;
						if (waiting === 0) useMcpStore.setState({ isWorking: false });
					});
			},
		});
	}, [router]);
}

/** Receives what the AIs ask for, and shows in the title bar that they can. */
export function McpConnection() {
	useMcpCalls();
	const { clients, isWorking } = useMcpStore();
	if (clients.length === 0) return null;

	const turnOff = async () => {
		try {
			await mcpApi.enable({ enabled: false });
			toast.success("Controle por IA desligado", {
				description: "Para usar de novo, ligue em Configurações > IA.",
			});
		} catch {
			toast.error("Não foi possível desligar. Feche o Capicorte para desconectar.");
		}
	};

	return (
		<Popover>
			<PopoverTrigger asChild>
				<button
					type="button"
					className="bg-primary/10 text-primary hover:bg-primary/20 ml-3 flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors"
				>
					<Bot className={cn("size-3.5", isWorking && "animate-pulse")} />
					{isWorking ? "IA editando..." : "IA conectada"}
				</button>
			</PopoverTrigger>
			<PopoverContent align="start" className="z-300 flex w-72 flex-col gap-3 p-4">
				<p className="text-sm font-medium">
					{[...new Set(clients)].join(", ")}{" "}
					{clients.length === 1 ? "pode" : "podem"} editar seus projetos
				</p>
				<p className="text-muted-foreground text-xs">
					Você vê cada mudança na hora. Ctrl+Z desfaz.
				</p>
				<Button variant="secondary" size="sm" onClick={() => void turnOff()}>
					Desconectar e desligar
				</Button>
			</PopoverContent>
		</Popover>
	);
}
