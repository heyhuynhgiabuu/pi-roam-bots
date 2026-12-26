import { type AvatarProps, createPlayer, definedOptions, renderAvatar } from "@meowsora/bloub-core/runtime";
import { createElement, type ReactElement, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { type BotAvatar, type BotStatusKind, type MascotRenderProps, mascotPropsForState } from "../bot-status.ts";

export function useMediaFlag(query: string): boolean {
	const [matches, setMatches] = useState(() =>
		typeof window !== "undefined" && typeof window.matchMedia === "function"
			? window.matchMedia(query).matches
			: false,
	);
	useEffect(() => {
		if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
		const media = window.matchMedia(query);
		const onChange = () => setMatches(media.matches);
		media.addEventListener("change", onChange);
		return () => media.removeEventListener("change", onChange);
	}, [query]);
	return matches;
}

export type BotMascotProps = {
	readonly avatar: BotAvatar;
	readonly status?: BotStatusKind;
	readonly size: number;
	readonly label?: string;
	readonly activeHeader?: boolean;
	readonly hovered?: boolean;
	readonly motionOverride?: MascotRenderProps;
	readonly paper?: string;
	readonly className?: string;
};

/**
 * Pure-SVG Bloub mascot wrapper with strict CSP hygiene (zero inline styles),
 * idle CPU gating (`frozenAt={0}`), and `prefers-reduced-motion` support.
 */
export function BotMascot({
	avatar,
	status = "idle",
	size,
	label,
	activeHeader = false,
	hovered = false,
	motionOverride,
	paper = "var(--semantic-color-background-surface)",
	className,
}: BotMascotProps): ReactElement {
	const reducedMotion = useMediaFlag("(prefers-reduced-motion: reduce)");
	const coarsePointer = useMediaFlag("(pointer: coarse)");
	const motion =
		motionOverride ?? mascotPropsForState(status, avatar, { activeHeader, hovered, reducedMotion, coarsePointer });

	const options = useMemo<AvatarProps>(
		() =>
			definedOptions({
				size,
				shape: avatar.shape,
				color: avatar.color,
				expression: motion.expression,
				state: motion.state,
				...(motion.frozenAt === undefined ? {} : { frozenAt: motion.frozenAt }),
				follow: motion.follow,
				fps: motion.fps,
				autoPause: true,
				paper,
				ariaLabel: label ?? "Bot avatar",
			}),
		[
			size,
			avatar.shape,
			avatar.color,
			motion.expression,
			motion.state,
			motion.frozenAt,
			motion.follow,
			motion.fps,
			paper,
			label,
		],
	);

	const [player] = useState(() => createPlayer(options));
	const [frame, setFrame] = useState(() => player.frame());
	const svgRef = useRef<SVGSVGElement | null>(null);
	const unmountRef = useRef<(() => void) | undefined>(undefined);
	const observeRef = useRef<(() => void) | undefined>(undefined);
	const frozenAtRef = useRef<number | undefined>(options.frozenAt);
	frozenAtRef.current = options.frozenAt;
	const uid = useId();

	useEffect(() => {
		player.update(options);
		setFrame(player.frame());
		const el = svgRef.current;
		if (el !== null) {
			observeRef.current?.();
			observeRef.current = options.frozenAt === undefined ? player.observe(el) : undefined;
		}
	}, [player, options]);

	useEffect(() => {
		const unsubscribe = player.subscribe(() => setFrame(player.frame()));
		return () => {
			unsubscribe();
			observeRef.current?.();
			observeRef.current = undefined;
			unmountRef.current?.();
			unmountRef.current = undefined;
			player.disconnect?.();
		};
	}, [player]);

	const attach = useCallback(
		(node: SVGSVGElement | null) => {
			if (svgRef.current === node) return;
			observeRef.current?.();
			observeRef.current = undefined;
			unmountRef.current?.();
			unmountRef.current = undefined;
			svgRef.current = node;
			if (node !== null) {
				unmountRef.current = player.mount(node);
				observeRef.current = frozenAtRef.current === undefined ? player.observe(node) : undefined;
			}
		},
		[player],
	);

	return renderAvatar<ReactNode, ReactElement>(createElement, options, player, frame, uid, {
		ref: attach,
		className,
	});
}
