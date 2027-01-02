"use client";

import { useEffect, useState } from "react";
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
import { useDriveStore } from "@/drive/store";

/** Closing would stop what goes to or comes from the Drive. */
export const isDriveBusy = () => {
	const { job, videoCount } = useDriveStore.getState();
	return job !== null || videoCount > 0;
};

export function CloseQuestion({
	isOpen,
	onOpenChange,
	onClose,
}: {
	isOpen: boolean;
	onOpenChange: (isOpen: boolean) => void;
	onClose: () => void;
}) {
	const isBusy = useDriveStore(
		({ job, videoCount }) => job !== null || videoCount > 0,
	);
	const [wasBusy, setWasBusy] = useState(false);

	// The text should not change while the question goes away
	useEffect(() => {
		if (isOpen) setWasBusy(isBusy);
	}, [isOpen, isBusy]);

	return (
		<AlertDialog open={isOpen} onOpenChange={onOpenChange}>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>
						{wasBusy
							? "O Google Drive ainda não terminou"
							: "O Google Drive terminou"}
					</AlertDialogTitle>
					<AlertDialogDescription>
						{wasBusy
							? "Se fechar agora, o que está a caminho para. O que já está salvo no computador e no Drive continua como está."
							: "Agora você já pode fechar o Capicorte."}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Continuar no app</AlertDialogCancel>
					<AlertDialogAction onClick={onClose}>
						{wasBusy ? "Fechar mesmo assim" : "Fechar"}
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
