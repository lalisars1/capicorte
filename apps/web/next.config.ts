import type { NextConfig } from "next";
import { withBotId } from "botid/next/config";

const isDesktop = process.env.NEXT_PUBLIC_DESKTOP === "1";

const nextConfig: NextConfig = {
	compiler: {
		removeConsole: process.env.NODE_ENV === "production",
	},
	reactStrictMode: true,
	productionBrowserSourceMaps: true,
	output: "standalone",
	images: {
		remotePatterns: [
			{
				protocol: "https",
				hostname: "plus.unsplash.com",
			},
			{
				protocol: "https",
				hostname: "images.unsplash.com",
			},
			{
				protocol: "https",
				hostname: "images.marblecms.com",
			},
			{
				protocol: "https",
				hostname: "lh3.googleusercontent.com",
			},
			{
				protocol: "https",
				hostname: "avatars.githubusercontent.com",
			},
			{
				protocol: "https",
				hostname: "api.iconify.design",
			},
			{
				protocol: "https",
				hostname: "api.simplesvg.com",
			},
			{
				protocol: "https",
				hostname: "api.unisvg.com",
			},
			{
				protocol: "https",
				hostname: "cdn.brandfetch.io",
			},
		],
	},
};

/**
 * Static build for the Tauri app. Only `*.desktop.tsx` files become routes,
 * which leaves out the API routes and the marketing pages.
 */
const desktopConfig: NextConfig = {
	...nextConfig,
	output: "export",
	pageExtensions: ["desktop.tsx"],
	productionBrowserSourceMaps: false,
	images: { unoptimized: true },
	// The archived code base has type errors of its own, see `tsc --noEmit`
	typescript: { ignoreBuildErrors: true },
};

// The plugin resolves its types from another installed copy of Next.js
type PluginConfig = ReturnType<typeof withBotId>;

export default isDesktop
	? (desktopConfig as PluginConfig)
	: withBotId(nextConfig as PluginConfig);
