import { namedContext } from "@earendil-works/pi-roam/v1/web";
import type { ComposerFooterViewProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useContext } from "react";
import { botsPlugin } from "../plugin.ts";

/**
 * `true` ONLY inside `BotsAppShell` when `!developerMode` (Consumer Mode).
 * Always `false` in `CodingApp`, on Home, and whenever `developerMode === true`.
 */
export const BotsConsumerContext = namedContext<boolean>(botsPlugin.id("consumer-mode"), false);

export const BotsConsumerProvider = BotsConsumerContext.Provider;

export function useBotsConsumerMode(): boolean {
	return useContext(BotsConsumerContext);
}

/**
 * Replaces `ComposerFooterView` globally while scoping consumer declutter strictly to `BotsConsumerContext`:
 * hides technical location + token/cost figures for Consumer Mode while preserving CodingApp & developerMode 1:1.
 */
export function BotsComposerFooter(props: ComposerFooterViewProps) {
	const consumer = useBotsConsumerMode();
	const { BuiltIn } = props;
	if (consumer) {
		return <BuiltIn {...props} figures={null} location={null} />;
	}
	return <BuiltIn {...props} />;
}
