import type { Metadata } from "next";
import { Inter } from "next/font/google";
import { ThemeProvider } from "next-themes";
import "./globals.css";
import "./desktop.css";
import { TitleBar } from "../components/desktop/title-bar";
import { UpdateNotice } from "../components/desktop/update-notice";
import { UnfinishedProjects } from "../drive/components/unfinished-projects";
import { MoveNotice } from "@/folders/components/move-notice";
import { Toaster } from "../components/ui/sonner";
import { TooltipProvider } from "../components/ui/tooltip";

const siteFont = Inter({ subsets: ["latin"] });

export const metadata: Metadata = { title: "Capicorte" };

/** Root layout of the desktop build: no analytics, bot checks or server env. */
export default function DesktopLayout({
	children,
}: Readonly<{ children: React.ReactNode }>) {
	return (
		<html lang="pt-BR" suppressHydrationWarning>
			<body className={`${siteFont.className} font-sans antialiased`}>
				<ThemeProvider
					attribute="class"
					defaultTheme="system"
					disableTransitionOnChange={true}
				>
					<TooltipProvider>
						<Toaster />
						<UpdateNotice />
						<UnfinishedProjects />
						<MoveNotice />
						<div className="bg-background flex h-dvh flex-col">
							<TitleBar />
							<div className="desktop-content">{children}</div>
						</div>
					</TooltipProvider>
				</ThemeProvider>
			</body>
		</html>
	);
}
