"use client";

import { Blend, CloudDownload, CloudUpload } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { MyTransition } from "@/transitions/custom/store";
import { MixPreview } from "@/transitions/components/mix-preview";
import type { DriveTransition, TransitionRow } from "../transitions";

const STATES: Record<TransitionRow["state"], string> = {
	"only-here": "Só neste computador",
	"only-there": "Só no Drive",
	same: "Salva no Drive",
	"newer-here": "Mudou neste computador depois da cópia",
	"newer-there": "A do Drive é mais nova",
};

export function TransitionList({
	rows,
	isBusy,
	onSave,
	onDownload,
}: {
	rows: TransitionRow[] | null;
	isBusy: boolean;
	onSave: (transitions: MyTransition[]) => void;
	onDownload: (transition: DriveTransition) => void;
}) {
	if (!rows) {
		return <p className="text-muted-foreground text-sm">Procurando...</p>;
	}
	if (rows.length === 0) {
		return (
			<div className="flex flex-col items-center gap-2 py-6 text-center">
				<Blend className="text-muted-foreground size-8" />
				<p className="text-sm font-medium">Nenhuma transição sua ainda</p>
				<p className="text-muted-foreground max-w-64 text-xs">
					Crie uma na aba Transições de um projeto. Ela aparece aqui para
					guardar no Drive.
				</p>
			</div>
		);
	}
	const unsaved = rows.flatMap(({ here, state }) =>
		here && (state === "only-here" || state === "newer-here") ? [here] : [],
	);
	return (
		<div className="flex min-w-0 flex-col gap-2">
			<div className="flex h-8 items-center justify-between gap-3">
				<h3 className="text-sm font-medium">Suas transições</h3>
				{unsaved.length > 1 && (
					<Button
						variant="outline"
						size="sm"
						disabled={isBusy}
						onClick={() => onSave(unsaved)}
					>
						<CloudUpload />
						Salvar todas
					</Button>
				)}
			</div>
			<ul className="-mr-2 flex max-h-72 flex-col gap-1 overflow-y-auto pr-2">
				{rows.map(({ id, name, here, onDrive, state }) => (
					<li
						key={id}
						className="group hover:bg-accent/50 flex items-center gap-3 rounded-lg p-1.5"
					>
						<div className="bg-accent flex size-10 shrink-0 items-center justify-center overflow-hidden rounded">
							{here ? (
								<MixPreview type="custom" recipe={here.recipe} />
							) : (
								<Blend className="text-muted-foreground size-4" />
							)}
						</div>
						<div className="flex min-w-0 flex-1 flex-col">
							<span className="truncate text-sm" title={name}>
								{name}
							</span>
							<span className="text-muted-foreground truncate text-xs">
								{STATES[state]}
							</span>
						</div>
						{onDrive && state !== "same" && (
							<Button
								variant={state === "newer-here" ? "ghost" : "secondary"}
								size="sm"
								disabled={isBusy}
								aria-label={`Baixar ${name}`}
								title={
									here
										? "Trocar a deste computador pela do Drive"
										: "Trazer do Drive para este computador"
								}
								onClick={() => onDownload(onDrive)}
							>
								<CloudDownload />
								Baixar
							</Button>
						)}
						{here && state !== "same" && (
							<Button
								variant={state === "newer-there" ? "ghost" : "secondary"}
								size="sm"
								disabled={isBusy}
								aria-label={`Salvar ${name}`}
								title={
									onDrive
										? "Trocar a do Drive pela deste computador"
										: "Salvar uma cópia no Drive"
								}
								onClick={() => onSave([here])}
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
