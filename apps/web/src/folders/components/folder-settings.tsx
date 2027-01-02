"use client";

import { useState } from "react";
import { toast } from "sonner";
import { isDriveBusy } from "@/components/desktop/close-question";
import { savePendingEdits } from "@/components/desktop/title-bar";
import {
	Section,
	SectionContent,
	SectionHeader,
	SectionTitle,
} from "@/components/section";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { EditorCore } from "@/core";
import { isLinux } from "@/site/desktop";
import {
	changeExportsFolder,
	invokeFolders,
	pickFolder,
	refreshFolders,
	useFoldersStore,
} from "../store";
import { ExportsFolder, FolderPath } from "./exports-folder";

const MOVE_ERRORS: Record<string, string> = {
	synced:
		"Esta pasta é do OneDrive, que pode estragar projetos abertos. Escolha uma fora dele.",
	"read-only": "O Windows não deixa o Capicorte gravar nela. Escolha outra.",
	same: "Os projetos já estão nesta pasta.",
	inside: "Escolha uma pasta fora da que guarda os projetos agora.",
};

type Question =
	| { kind: "move"; useDefault: boolean; path: string }
	| { kind: "existing"; useDefault: boolean }
	| { kind: "delete" };

function formatSize({ bytes }: { bytes: number }): string {
	const megabytes = bytes / 1024 ** 2;
	return megabytes < 1024
		? `${Math.max(1, Math.round(megabytes))} MB`
		: `${(megabytes / 1024).toFixed(1).replace(".", ",")} GB`;
}

export function FolderSettings() {
	const status = useFoldersStore((state) => state.status);
	const [question, setQuestion] = useState<Question | null>(null);
	const previous = status?.previous ?? [];

	const askToMove = async () => {
		try {
			const path = await pickFolder({ title: "Onde guardar os projetos" });
			if (path) setQuestion({ kind: "move", useDefault: false, path });
		} catch {
			toast.error("Não foi possível abrir a escolha de pastas");
		}
	};

	const move = async ({
		useDefault,
		useExisting,
	}: {
		useDefault: boolean;
		useExisting?: boolean;
	}) => {
		const editor = EditorCore.getInstance();
		if (editor.project.getExportState().isExporting) {
			toast.error("Espere a exportação terminar");
			return;
		}
		if (isDriveBusy()) {
			toast.error("Espere o Google Drive terminar");
			return;
		}
		try {
			await savePendingEdits();
			await invokeFolders("move_projects", { useDefault, useExisting });
		} catch (error) {
			if (String(error) === "has-projects") {
				setQuestion({ kind: "existing", useDefault });
				return;
			}
			toast.error("Não foi possível usar esta pasta", {
				description: MOVE_ERRORS[String(error)],
			});
		}
	};

	const deletePrevious = async () => {
		try {
			await invokeFolders("delete_previous");
			toast.success("Cópia antiga apagada");
		} catch {
			toast.error("Não foi possível apagar tudo", {
				description: "Feche outras janelas do Capicorte e tente de novo.",
			});
		}
		await refreshFolders();
	};

	return (
		<>
			<Section showTopBorder={false}>
				<SectionHeader>
					<SectionTitle className="flex-1">Pasta dos vídeos</SectionTitle>
				</SectionHeader>
				<SectionContent className="flex flex-col gap-2">
					<p className="text-muted-foreground text-xs leading-relaxed">
						Onde ficam os vídeos exportados.
					</p>
					<ExportsFolder />
					{status?.exports && (
						<Button
							variant="ghost"
							size="sm"
							onClick={() => void changeExportsFolder({ useDefault: true })}
						>
							Voltar para Vídeos\Capicorte
						</Button>
					)}
				</SectionContent>
			</Section>

			{!isLinux() && (
				<Section showTopBorder={false}>
					<SectionHeader>
						<SectionTitle className="flex-1">Pasta dos projetos</SectionTitle>
					</SectionHeader>
					<SectionContent className="flex flex-col gap-2">
						<p className="text-muted-foreground text-xs leading-relaxed">
							Onde ficam todos os projetos e os arquivos importados neles.
						</p>
						<div className="flex items-center gap-1.5">
							<FolderPath path={status?.projects ?? "Pasta do Capicorte"} />
							<Button
								variant="secondary"
								size="sm"
								className="h-8"
								aria-label="Trocar a pasta dos projetos"
								onClick={() => void askToMove()}
							>
								Trocar
							</Button>
						</div>
						{status?.projects && (
							<Button
								variant="ghost"
								size="sm"
								onClick={() =>
									setQuestion({
										kind: "move",
										useDefault: true,
										path: "a pasta do Capicorte",
									})
								}
							>
								Voltar para a pasta do Capicorte
							</Button>
						)}
						{previous.map(({ path, bytes }) => (
							<p
								key={path}
								className="text-muted-foreground text-xs leading-relaxed break-all"
							>
								Há uma cópia antiga dos projetos em {path} (
								{formatSize({ bytes })}).
							</p>
						))}
						{previous.length > 0 && (
							<Button
								variant="secondary"
								size="sm"
								onClick={() => setQuestion({ kind: "delete" })}
							>
								Apagar cópia antiga
							</Button>
						)}
					</SectionContent>
				</Section>
			)}

			<AlertDialog
				open={question !== null}
				onOpenChange={(isOpen) => {
					if (!isOpen) setQuestion(null);
				}}
			>
				{question?.kind === "move" && (
					<AlertDialogContent>
						<AlertDialogHeader>
							<AlertDialogTitle>Levar os projetos?</AlertDialogTitle>
							<AlertDialogDescription className="break-words">
								O Capicorte vai fechar, copiar todos os projetos para{" "}
								{question.path} e abrir de novo. A cópia de agora fica guardada
								até você apagar.
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>Cancelar</AlertDialogCancel>
							<AlertDialogAction
								onClick={() => void move({ useDefault: question.useDefault })}
							>
								Levar e reabrir
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				)}
				{question?.kind === "existing" && (
					<AlertDialogContent>
						<AlertDialogHeader>
							<AlertDialogTitle>Já há projetos nesta pasta</AlertDialogTitle>
							<AlertDialogDescription>
								Você pode abrir os que estão lá ou levar os de agora. Nenhum dos
								dois é apagado, mas só um grupo aparece por vez.
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>Cancelar</AlertDialogCancel>
							<AlertDialogAction
								onClick={() =>
									void move({
										useDefault: question.useDefault,
										useExisting: true,
									})
								}
							>
								Abrir os de lá
							</AlertDialogAction>
							<AlertDialogAction
								onClick={() =>
									void move({
										useDefault: question.useDefault,
										useExisting: false,
									})
								}
							>
								Levar os de agora
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				)}
				{question?.kind === "delete" && (
					<AlertDialogContent>
						<AlertDialogHeader>
							<AlertDialogTitle>Apagar a cópia antiga?</AlertDialogTitle>
							<AlertDialogDescription>
								Confira antes se os projetos abrem bem na pasta nova. Não dá para
								desfazer.
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>Cancelar</AlertDialogCancel>
							<AlertDialogAction onClick={() => void deletePrevious()}>
								Apagar
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				)}
			</AlertDialog>
		</>
	);
}
