"use client";

import { Cloud, CloudDownload, CloudUpload, Film } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { savePendingEdits } from "@/components/desktop/title-bar";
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
import { Button, buttonVariants } from "@/components/ui/button";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEditor } from "@/editor/use-editor";
import {
	loadMyTransitions,
	type MyTransition,
	useMyTransitionsStore,
} from "@/transitions/custom/store";
import { formatDate } from "@/utils/date";
import { driveApi } from "../api";
import {
	cancelDriveJob,
	connectDrive,
	disconnectDrive,
	loadDrive,
	runDriveJob,
	useDriveStore,
} from "../store";
import {
	type DriveProject,
	downloadTransition,
	openProjectFromDrive,
	saveProjectToDrive,
	saveTransitionsToDrive,
} from "../sync";
import { buildTransitionRows, type DriveTransition } from "../transitions";
import { buildProjectRows, formatBytes, maskEmail, type ProjectRow } from "../view";
import { TransitionList } from "./transition-list";

type Question =
	| { kind: "replace-there"; project: LocalProject }
	| { kind: "replace-here"; driveProject: DriveProject };

type LocalProject = Pick<ProjectRow, "id" | "name">;

/** In the editor it saves the open project, and elsewhere it opens others. */
export function DriveDialog({
	isOpen,
	onOpenChange,
	initialTab = "projects",
}: {
	isOpen: boolean;
	onOpenChange: (isOpen: boolean) => void;
	initialTab?: "projects" | "transitions";
}) {
	const editor = useEditor();
	const activeProject = useEditor((e) => e.project.getActiveOrNull());
	const localProjects = useEditor((e) => e.project.getSavedProjects());
	const { status, isConnecting, account, projects, transitions, job } =
		useDriveStore();
	const myTransitions = useMyTransitionsStore((state) => state.items);
	const [question, setQuestion] = useState<Question | null>(null);

	useEffect(() => {
		if (!isOpen) return;
		void loadDrive();
		void loadMyTransitions();
	}, [isOpen]);

	const save = async ({
		project,
		shouldReplace,
	}: {
		project: LocalProject;
		shouldReplace: boolean;
	}) => {
		const { id: projectId, name } = project;
		const result = await runDriveJob({
			text: `Salvando "${name}"`,
			run: async (transfer) => {
				if (activeProject) await savePendingEdits();
				return saveProjectToDrive({ projectId, shouldReplace, ...transfer });
			},
			onConflict: () => setQuestion({ kind: "replace-there", project }),
		});
		if (!result) return;
		const lost = result.value;
		if (lost.length > 0) {
			toast.warning("Projeto salvo no Google Drive, mas faltam arquivos", {
				description: `Não estão mais neste computador nem no Drive: ${lost.join(", ")}`,
				duration: 20_000,
			});
		} else {
			toast.success("Projeto salvo no Google Drive", { description: name });
		}
		await loadDrive();
	};

	const open = async ({
		driveProject,
		asCopy,
	}: {
		driveProject: DriveProject;
		asCopy: boolean;
	}) => {
		const result = await runDriveJob({
			text: `Trazendo "${driveProject.name}"`,
			run: (transfer) =>
				openProjectFromDrive({
					driveProject,
					asCopy,
					isOpen: () =>
						editor.project.getActiveOrNull()?.metadata.id ===
						driveProject.projectId,
					...transfer,
				}),
		});
		if (!result) return;
		await editor.project.loadAllProjects();
		toast.success("Projeto pronto neste computador", {
			description: driveProject.name,
		});
		onOpenChange(false);
	};

	const saveTransitions = async (items: MyTransition[]) => {
		const text =
			items.length === 1
				? `Salvando "${items[0].recipe.name}"`
				: `Salvando ${items.length} transições`;
		const result = await runDriveJob({
			text,
			run: (transfer) =>
				saveTransitionsToDrive({ transitions: items, ...transfer }),
		});
		if (result) {
			toast.success(
				items.length === 1
					? "Transição salva no Google Drive"
					: "Transições salvas no Google Drive",
			);
		}
		// Some may be there even if it stopped halfway
		await loadDrive();
	};

	const download = async (transition: DriveTransition) => {
		const result = await runDriveJob({
			text: `Trazendo "${transition.name}"`,
			run: (transfer) => downloadTransition({ transition, ...transfer }),
		});
		if (!result) return;
		toast.success("Transição pronta neste computador", {
			description: `"${transition.name}" está em Minhas transições`,
		});
	};

	const askToOpen = (driveProject: DriveProject) => {
		const isHere = localProjects.some(({ id }) => id === driveProject.projectId);
		if (isHere) setQuestion({ kind: "replace-here", driveProject });
		else void open({ driveProject, asCopy: false });
	};

	const activeRow = activeProject && {
		id: activeProject.metadata.id,
		name: activeProject.metadata.name,
	};
	const savedCopy = projects?.find(
		({ projectId }) => projectId === activeRow?.id,
	);

	return (
		<>
			<Dialog
				open={isOpen}
				onOpenChange={(next) => {
					// What comes from the Drive should not meet other changes
					if (!next && job && !activeProject) return;
					onOpenChange(next);
				}}
			>
				{/* The column must not grow with a long name */}
				<DialogContent className="max-w-xl grid-cols-1">
					<DialogHeader>
						<DialogTitle>Google Drive</DialogTitle>
						<DialogDescription>
							Guarde projetos, transições e vídeos na sua conta e abra em outro computador.
						</DialogDescription>
					</DialogHeader>
					<DialogBody>
						{status && !status.isAvailable && (
							<p className="text-sm">
								O Google Drive ainda não está ligado nesta versão do Capicorte.
							</p>
						)}

						{status?.isAvailable && !status.isConnected && (
							<>
								<p className="text-muted-foreground text-sm">
									O login abre no seu navegador. O Capicorte não vê sua senha e só
									enxerga no Drive os arquivos que ele mesmo criar.
								</p>
								{isConnecting ? (
									<div className="flex items-center justify-between gap-3">
										<span className="text-sm" role="status">
											Termine o login no navegador...
										</span>
										<Button
											variant="outline"
											onClick={() => void driveApi.cancelConnect()}
										>
											Cancelar
										</Button>
									</div>
								) : (
									<Button onClick={() => void connectDrive()}>
										Conectar Google Drive
									</Button>
								)}
							</>
						)}

						{status?.isConnected && (
							<>
								<Account
									account={account}
									isBusy={!!job}
									onDisconnect={() => void disconnectDrive()}
								/>

								{job && (
									<div
										className="bg-accent/50 flex flex-col gap-2.5 rounded-lg border p-3"
										role="status"
									>
										<div className="flex items-center justify-between gap-3">
											<span className="min-w-0 truncate text-sm">
												{job.text}
												{job.progress !== null &&
													`: ${Math.round(job.progress * 100)}%`}
											</span>
											<Button
												variant="outline"
												size="sm"
												onClick={cancelDriveJob}
											>
												Cancelar
											</Button>
										</div>
										<Progress value={(job.progress ?? 0) * 100} />
									</div>
								)}

								<Tabs
									defaultValue={initialTab}
									className="flex min-w-0 flex-col gap-3"
								>
									<TabsList className="gap-1 self-start">
										<TabsTrigger value="projects">Projetos</TabsTrigger>
										<TabsTrigger value="transitions">Transições</TabsTrigger>
									</TabsList>
									<TabsContent value="projects">
										{activeRow ? (
											!job && (
												<div className="flex flex-col gap-2.5">
													<Button
														onClick={() =>
															void save({ project: activeRow, shouldReplace: false })
														}
													>
														<CloudUpload />
														Salvar este projeto no Drive
													</Button>
													<p className="text-muted-foreground text-xs">
														{savedCopy?.savedAt
															? `Última cópia no Drive: ${formatMoment({ date: savedCopy.savedAt })}.`
															: "Vão junto os vídeos, fotos e áudios do projeto."}{" "}
														Para abrir um projeto do Drive, saia deste primeiro.
													</p>
												</div>
											)
										) : (
											<ProjectList
												rows={
													projects &&
													buildProjectRows({
														local: localProjects,
														onDrive: projects,
													})
												}
												isBusy={!!job}
												onSave={(project) =>
													void save({ project, shouldReplace: false })
												}
												onOpen={askToOpen}
											/>
										)}
									</TabsContent>
									<TabsContent value="transitions">
										<TransitionList
											rows={
												transitions &&
												buildTransitionRows({
													local: myTransitions,
													onDrive: transitions,
												})
											}
											isBusy={!!job}
											onSave={(items) => void saveTransitions(items)}
											onDownload={(transition) => void download(transition)}
										/>
									</TabsContent>
								</Tabs>
							</>
						)}
					</DialogBody>
				</DialogContent>
			</Dialog>

			<AlertDialog
				open={question !== null}
				onOpenChange={(next) => {
					if (!next) setQuestion(null);
				}}
			>
				{question?.kind === "replace-there" && (
					<AlertDialogContent>
						<AlertDialogHeader>
							<AlertDialogTitle>Trocar a cópia do Drive?</AlertDialogTitle>
							<AlertDialogDescription>
								A cópia que está lá foi salva por outro computador ou é diferente
								da que você abriu aqui. Se continuar, ela é trocada pela deste
								computador.
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>Cancelar</AlertDialogCancel>
							<AlertDialogAction
								onClick={() =>
									void save({ project: question.project, shouldReplace: true })
								}
							>
								Trocar pela deste computador
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				)}
				{question?.kind === "replace-here" && (
					<AlertDialogContent>
						<AlertDialogHeader>
							<AlertDialogTitle>
								Este projeto já está neste computador
							</AlertDialogTitle>
							<AlertDialogDescription>
								Trocar apaga as mudanças feitas aqui e que não estão no Drive. Na
								dúvida, abra como cópia e fique com os dois.
							</AlertDialogDescription>
						</AlertDialogHeader>
						<AlertDialogFooter>
							<AlertDialogCancel>Cancelar</AlertDialogCancel>
							<AlertDialogAction
								className={buttonVariants({ variant: "outline" })}
								onClick={() =>
									void open({
										driveProject: question.driveProject,
										asCopy: false,
									})
								}
							>
								Trocar
							</AlertDialogAction>
							<AlertDialogAction
								onClick={() =>
									void open({
										driveProject: question.driveProject,
										asCopy: true,
									})
								}
							>
								Abrir como cópia
							</AlertDialogAction>
						</AlertDialogFooter>
					</AlertDialogContent>
				)}
			</AlertDialog>
		</>
	);
}

const formatMoment = ({ date }: { date: Date }) =>
	`${formatDate({ date })}, ${date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;

function Account({
	account,
	isBusy,
	onDisconnect,
}: {
	account: ReturnType<typeof useDriveStore.getState>["account"];
	isBusy: boolean;
	onDisconnect: () => void;
}) {
	const space = account?.space;
	const freeBytes = space
		? Math.max(0, space.totalBytes - space.usedBytes)
		: null;
	return (
		<div className="bg-accent/50 flex items-center gap-3 rounded-lg border p-3">
			<div className="bg-primary/15 text-primary flex size-10 shrink-0 items-center justify-center rounded-full">
				<Cloud className="size-5" />
			</div>
			<div className="flex min-w-0 flex-1 flex-col gap-1.5">
				<span className="truncate text-sm font-medium">
					{account ? maskEmail(account) || "Conta conectada" : "Carregando..."}
				</span>
				{space && freeBytes !== null && (
					<>
						<Progress
							className="bg-foreground/15 h-1"
							value={(space.usedBytes / space.totalBytes) * 100}
							aria-label="Espaço usado no Drive"
						/>
						<span className="text-muted-foreground text-xs">
							{formatBytes({ bytes: freeBytes })} livres de{" "}
							{formatBytes({ bytes: space.totalBytes })}
						</span>
					</>
				)}
			</div>
			<Button
				variant="outline"
				size="sm"
				disabled={isBusy}
				onClick={onDisconnect}
			>
				Desconectar
			</Button>
		</div>
	);
}

function ProjectList({
	rows,
	isBusy,
	onSave,
	onOpen,
}: {
	rows: ProjectRow[] | null;
	isBusy: boolean;
	onSave: (project: LocalProject) => void;
	onOpen: (project: DriveProject) => void;
}) {
	if (!rows) {
		return <p className="text-muted-foreground text-sm">Procurando...</p>;
	}
	if (rows.length === 0) {
		return (
			<div className="flex flex-col items-center gap-2 py-6 text-center">
				<Film className="text-muted-foreground size-8" />
				<p className="text-sm font-medium">Nenhum projeto ainda</p>
				<p className="text-muted-foreground max-w-64 text-xs">
					Os projetos que você criar aqui ou salvar no Drive aparecem nesta
					lista.
				</p>
			</div>
		);
	}
	return (
		<div className="flex min-w-0 flex-col gap-2">
			<h3 className="text-sm font-medium">Seus projetos</h3>
			<ul className="-mr-2 flex max-h-72 flex-col gap-1 overflow-y-auto pr-2">
				{rows.map(({ id, name, thumbnail, isHere, onDrive }) => (
					<li
						key={onDrive?.folder.id ?? id}
						className="hover:bg-accent/50 flex items-center gap-3 rounded-lg p-1.5"
					>
						<div className="bg-accent flex h-10 w-16 shrink-0 items-center justify-center overflow-hidden rounded">
							{thumbnail ? (
								// biome-ignore lint/performance/noImgElement: it is already in the memory
								<img src={thumbnail} alt="" className="size-full object-cover" />
							) : (
								<Film className="text-muted-foreground size-4" />
							)}
						</div>
						<div className="flex min-w-0 flex-1 flex-col">
							<span className="truncate text-sm" title={name}>
								{name}
							</span>
							<span className="text-muted-foreground truncate text-xs">
								{!onDrive
									? "Só neste computador"
									: `${isHere ? "Última cópia" : "Só no Drive"}${onDrive.savedAt ? `: ${formatMoment({ date: onDrive.savedAt })}` : ""}`}
							</span>
						</div>
						{onDrive && (
							<Button
								variant={isHere ? "ghost" : "secondary"}
								size="sm"
								disabled={isBusy}
								aria-label={`Baixar ${name}`}
								title="Trazer do Drive para este computador"
								onClick={() => onOpen(onDrive)}
							>
								<CloudDownload />
								Baixar
							</Button>
						)}
						{isHere && (
							<Button
								variant="secondary"
								size="sm"
								disabled={isBusy}
								aria-label={`Salvar ${name}`}
								title="Salvar uma cópia no Drive"
								onClick={() => onSave({ id, name })}
							>
								<CloudUpload />
								Salvar
							</Button>
						)}
					</li>
				))}
			</ul>
		</div>
	);
}
