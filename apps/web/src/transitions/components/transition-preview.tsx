import { isMixTransition, type TransitionType } from "@/transitions";
import { MixPreview } from "./mix-preview";

// Still in the middle of the change, and moving while the mouse is over it
const STYLES = `
.transition-preview > * { position: absolute; inset: 0; display: grid; place-items: center;
	animation: 2.4s linear -1.2s infinite paused; }
.group:hover .transition-preview > * { animation-play-state: running; }
.transition-preview[data-type=fade] > * { animation-delay: -0.96s; }
[data-type=dissolve] > .to { animation-name: transition-appear; }
[data-type=fade] > .to { animation-name: transition-swap; }
[data-type=fade] > .black { animation-name: transition-darken; }
[data-type=slide] > .from { animation-name: transition-push-out; }
[data-type=slide] > .to { animation-name: transition-push-in; }
[data-type=zoom] > .from { animation-name: transition-grow-out; }
[data-type=zoom] > .to { animation-name: transition-grow-in; }
[data-type=wipe] > .to { animation-name: transition-wipe; }
@keyframes transition-appear { 0%, 20% { opacity: 0; } 80%, 100% { opacity: 1; } }
@keyframes transition-swap { 0%, 49.9% { opacity: 0; } 50%, 100% { opacity: 1; } }
@keyframes transition-darken { 0%, 20%, 80%, 100% { opacity: 0; } 50% { opacity: 1; } }
@keyframes transition-push-out { 0%, 20% { transform: none; } 80%, 100% { transform: translateX(-100%); } }
@keyframes transition-push-in { 0%, 20% { transform: translateX(100%); } 80%, 100% { transform: none; } }
@keyframes transition-grow-out { 0%, 20% { transform: none; } 80%, 100% { transform: scale(1.6); } }
@keyframes transition-grow-in { 0%, 20% { transform: scale(0.5); opacity: 0; } 80%, 100% { transform: none; opacity: 1; } }
@keyframes transition-wipe { 0%, 20% { clip-path: inset(0 100% 0 0); } 80%, 100% { clip-path: inset(0); } }
`;

export function TransitionPreview({ type }: { type: TransitionType }) {
	if (isMixTransition(type)) return <MixPreview type={type} />;

	return (
		<>
			<style href="transition-preview" precedence="default">
				{STYLES}
			</style>
			<div
				aria-hidden="true"
				data-type={type}
				className="transition-preview relative size-full overflow-hidden text-2xl font-bold text-white"
			>
				<div className="from bg-linear-to-br from-amber-400 to-rose-500">1</div>
				<div className="to bg-linear-to-br from-sky-400 to-indigo-600">2</div>
				{type === "fade" && <div className="black bg-black" />}
			</div>
		</>
	);
}
