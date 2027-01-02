"use client";

import { Copy, Minus, Square, X } from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";
import { EditorCore } from "@/core";
import { McpConnection } from "@/mcp/components/mcp-connection";
import { DEFAULT_LOGO_URL } from "@/site/brand";
import { cn } from "@/utils/ui";
import { CloseQuestion, isDriveBusy } from "./close-question";

/** The part of Tauri's window API that the app uses. */
interface AppWindow {
	minimize(): Promise<void>;
	toggleMaximize(): Promise<void>;
	close(): Promise<void>;
	isMaximized(): Promise<boolean>;
	onResized(handler: () => void): Promise<() => void>;
	onCloseRequested(
		handler: (event: { preventDefault(): void }) => Promise<void>,
	): Promise<() => void>;
	destroy(): Promise<void>;
}

declare global {
	interface Window {
		__TAURI__?: {
			window: { getCurrentWindow(): AppWindow };
			core: {
				invoke<T>(
					command: string,
					args?: Record<string, unknown> | Uint8Array,
					options?: { headers: Record<string, string> },
				): Promise<T>;
				Channel: new <T>() => { onmessage: (message: T) => void };
			};
		};
	}
}

const MAX_SAVE_WAIT_MS = 3000;

const getAppWindow = () => window.__TAURI__?.window.getCurrentWindow();

/** Edits are saved with a short delay, which closing must not cut off. */
export async function savePendingEdits(): Promise<void> {
	const editor = EditorCore.getInstance();
	const deadline = performance.now() + MAX_SAVE_WAIT_MS;
	while (
		editor.project.getActiveOrNull() &&
		editor.save.getIsDirty() &&
		performance.now() < deadline
	) {
		// Returns at once when a save is already running, hence the loop
		await Promise.race([
			editor.save.flush().catch(() => {}),
			new Promise((resolve) => setTimeout(resolve, MAX_SAVE_WAIT_MS)),
		]);
		await new Promise((resolve) => setTimeout(resolve, 30));
	}
}

export function TitleBar() {
	const [isMaximized, setIsMaximized] = useState(false);
	const [isAskingToClose, setIsAskingToClose] = useState(false);

	useEffect(() => {
		const appWindow = getAppWindow();
		if (!appWindow) return;
		const update = () => void appWindow.isMaximized().then(setIsMaximized);
		update();
		const listeners = [
			appWindow.onResized(update),
			appWindow.onCloseRequested(async (event) => {
				if (isDriveBusy()) {
					event.preventDefault();
					setIsAskingToClose(true);
					return;
				}
				await savePendingEdits();
			}),
		];
		return () => {
			for (const listener of listeners) void listener.then((stop) => stop());
		};
	}, []);

	return (
		<div
			data-tauri-drag-region
			className="bg-background text-foreground pointer-events-auto relative z-300 flex h-9 shrink-0 items-center select-none"
		>
			<div className="pointer-events-none flex items-center gap-2 pl-3.5">
				<Image
					src={DEFAULT_LOGO_URL}
					alt=""
					width={20}
					height={20}
					className="size-5"
				/>
				<span className="text-xs font-semibold tracking-tight">Capicorte</span>
			</div>
			<McpConnection />
			<CloseQuestion
				isOpen={isAskingToClose}
				onOpenChange={setIsAskingToClose}
				onClose={() =>
					void savePendingEdits().finally(() => getAppWindow()?.destroy())
				}
			/>
			<div className="ml-auto flex h-full">
				<WindowButton
					label="Minimizar"
					onClick={() => void getAppWindow()?.minimize()}
				>
					<Minus />
				</WindowButton>
				<WindowButton
					label={isMaximized ? "Restaurar" : "Maximizar"}
					onClick={() => void getAppWindow()?.toggleMaximize()}
				>
					{isMaximized ? (
						<Copy className="size-3! -scale-x-100" />
					) : (
						<Square className="size-3!" />
					)}
				</WindowButton>
				<WindowButton
					label="Fechar janela"
					className="hover:bg-[#e5484d] hover:text-white"
					onClick={() => void getAppWindow()?.close()}
				>
					<X />
				</WindowButton>
			</div>
		</div>
	);
}

function WindowButton({
	label,
	className,
	onClick,
	children,
}: {
	label: string;
	className?: string;
	onClick: () => void;
	children: React.ReactNode;
}) {
	return (
		<button
			type="button"
			aria-label={label}
			tabIndex={-1}
			onClick={onClick}
			className={cn(
				"text-muted-foreground hover:bg-accent hover:text-foreground flex h-full w-11.5 items-center justify-center transition-colors [&_svg]:size-3.5",
				className,
			)}
		>
			{children}
		</button>
	);
}
