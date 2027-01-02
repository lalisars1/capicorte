"use client";

import { Check, Copy, Folder, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
	Section,
	SectionContent,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { isLinux } from "@/site/desktop";
import { mcpApi, type McpStatus } from "../api";
import { useMcpStore } from "../store";

const FOLDER_ERRORS: Record<string, string> = {
	missing: "Esta pasta não existe. Copie o endereço completo dela.",
	"not-local": "Use uma pasta deste computador, com o endereço completo.",
	"whole-disk": "Escolha uma pasta, não o disco inteiro.",
};

function getClientConfigs({ executable }: { executable: string }) {
	const json = JSON.stringify(
		{ mcpServers: { capicorte: { command: executable, args: ["--mcp"] } } },
		null,
		2,
	);
	return [
		{
			name: "Claude Code",
			hint: "Cole no terminal.",
			text: `claude mcp add --scope user capicorte -- "${executable}" --mcp`,
		},
		{
			name: "Claude Desktop, Cursor e outros",
			hint: "Cole no arquivo de configuração de MCP do programa. Se já houver outros servidores, junte só a parte do capicorte.",
			text: json,
		},
	];
}

export function McpSettings() {
	const [status, setStatus] = useState<McpStatus | null>(null);
	const [newFolder, setNewFolder] = useState("");
	const clients = useMcpStore((state) => state.clients);

	const refresh = useCallback(async () => {
		try {
			setStatus(await mcpApi.getStatus());
		} catch (error) {
			console.error("Could not read the MCP settings:", error);
		}
	}, []);

	// It can also be turned off in the title bar, which ends the connections
	useEffect(() => void refresh(), [refresh, clients]);

	if (!status) return null;
	const { enabled, folders, suggestions, executable } = status;

	const toggle = async (isOn: boolean) => {
		try {
			await mcpApi.enable({ enabled: isOn });
		} catch (error) {
			console.error("Could not switch MCP:", error);
			toast.error(isOn ? "Não foi possível ligar" : "Não foi possível desligar");
		}
		await refresh();
	};

	const allow = async (path: string) => {
		try {
			await mcpApi.allowFolder({ path });
			setNewFolder("");
		} catch (error) {
			toast.error(
				FOLDER_ERRORS[String(error)] ?? "Não foi possível liberar esta pasta.",
			);
		}
		await refresh();
	};

	const forget = async (path: string) => {
		try {
			await mcpApi.forgetFolder({ path });
		} catch {
			toast.error("Não foi possível tirar esta pasta.");
		}
		await refresh();
	};

	const unused = suggestions.filter(({ path }) => !folders.includes(path));

	return (
		<div className="flex flex-col">
			<Section showTopBorder={false}>
				<SectionHeader className="justify-between">
					<SectionTitle className="flex-1">Controle por IA</SectionTitle>
					<Switch
						aria-label="Controle por IA"
						checked={enabled}
						onCheckedChange={(isOn) => void toggle(isOn)}
					/>
				</SectionHeader>
				<SectionContent>
					<p className="text-muted-foreground text-xs leading-relaxed">
						Deixa programas de IA deste computador, como o Claude, verem e
						editarem seus projetos. Os textos e as imagens que a IA pedir vão
						para a empresa dela.
					</p>
				</SectionContent>
			</Section>

			{enabled && (
				<>
					<Section showTopBorder={false}>
						<SectionHeader>
							<SectionTitle className="flex-1">Pastas liberadas</SectionTitle>
						</SectionHeader>
						<SectionContent className="flex flex-col gap-2">
							<p className="text-muted-foreground text-xs leading-relaxed">
								A IA só importa vídeos, fotos e áudios destas pastas. Ela não
								muda nem apaga seus arquivos.
							</p>
							{folders.map((path) => (
								<div
									key={path}
									className="bg-accent flex items-center gap-2 rounded-md py-1 pr-1 pl-2.5"
								>
									<Folder className="text-muted-foreground size-3.5 shrink-0" />
									<span className="min-w-0 flex-1 truncate text-xs" title={path}>
										{path}
									</span>
									<Button
										variant="ghost"
										size="icon"
										className="size-6"
										aria-label={`Tirar ${path}`}
										onClick={() => void forget(path)}
									>
										<X className="size-3.5" />
									</Button>
								</div>
							))}
							{unused.length > 0 && (
								<div className="flex flex-wrap gap-1.5">
									{unused.map(({ name, path }) => (
										<Button
											key={path}
											variant="secondary"
											size="sm"
											title={path}
											onClick={() => void allow(path)}
										>
											+ {name}
										</Button>
									))}
								</div>
							)}
							<form
								className="flex gap-1.5"
								onSubmit={(event) => {
									event.preventDefault();
									if (newFolder.trim()) {
										void allow(newFolder.trim().replace(/^"|"$/g, ""));
									}
								}}
							>
								<Input
									value={newFolder}
									onChange={(event) => setNewFolder(event.target.value)}
									placeholder={
										isLinux() ? "Outra pasta: /home/..." : "Outra pasta: C:\\..."
									}
									aria-label="Endereço de outra pasta"
									className="h-8 min-w-0 flex-1 text-xs"
								/>
								<Button
									type="submit"
									variant="secondary"
									size="sm"
									className="h-8"
									disabled={!newFolder.trim()}
								>
									Liberar
								</Button>
							</form>
						</SectionContent>
					</Section>

					<Section showTopBorder={false}>
						<SectionHeader>
							<SectionTitle className="flex-1">Conectar uma IA</SectionTitle>
						</SectionHeader>
						<SectionContent className="flex flex-col gap-4">
							<p className="text-muted-foreground text-xs leading-relaxed">
								Só precisa fazer uma vez. Depois, reinicie a IA e deixe o
								Capicorte aberto.
							</p>
							{getClientConfigs({ executable }).map((config) => (
								<CopyBox key={config.name} {...config} />
							))}
						</SectionContent>
					</Section>
				</>
			)}
		</div>
	);
}

function CopyBox({
	name,
	hint,
	text,
}: {
	name: string;
	hint: string;
	text: string;
}) {
	const [isCopied, setIsCopied] = useState(false);

	useEffect(() => {
		if (!isCopied) return;
		const timer = setTimeout(() => setIsCopied(false), 2000);
		return () => clearTimeout(timer);
	}, [isCopied]);

	const copy = async () => {
		try {
			await navigator.clipboard.writeText(text);
			setIsCopied(true);
		} catch {
			toast.error("Não foi possível copiar. Selecione o texto e copie.");
		}
	};

	return (
		<div className="flex flex-col gap-1.5">
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs font-medium">{name}</span>
				<Button
					variant="secondary"
					size="sm"
					aria-label={`Copiar para ${name}`}
					onClick={() => void copy()}
				>
					{isCopied ? <Check /> : <Copy />}
					{isCopied ? "Copiado" : "Copiar"}
				</Button>
			</div>
			<pre className="bg-accent max-h-40 overflow-auto rounded-md p-2.5 text-[11px] leading-relaxed break-all whitespace-pre-wrap select-text">
				{text}
			</pre>
			<p className="text-muted-foreground text-xs">{hint}</p>
		</div>
	);
}
