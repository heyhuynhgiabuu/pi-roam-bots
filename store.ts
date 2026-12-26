import {
	bool,
	eq,
	type FacetHost,
	invalid,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { BotProfileId } from "./contract.ts";
import { botsPlugin } from "./plugin.ts";

export const StoredBotProfile = obj({
	thing: BotProfileId,
	shape: str(),
	color: str(),
	expression: str(),
	role: str(),
	pinned: bool(),
});

export type StoredBotProfile = Static<typeof StoredBotProfile>;

const Profiles = botsPlugin.table("profiles", {
	version: 1,
	columns: {
		thing: BotProfileId,
		shape: str(),
		color: str(),
		expression: str(),
		role: str(),
		pinned: bool(),
	},
	key: ["thing"],
});

export const BotProfileStore = botsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		profiles: queries(StoredBotProfile, { one: obj({ thing: BotProfileId }) }),
		put: method(StoredBotProfile, nul()),
		patch: method(
			obj({
				thing: BotProfileId,
				shape: opt(str()),
				color: opt(str()),
				expression: opt(str()),
				role: opt(str()),
				pinned: opt(bool()),
			}),
			StoredBotProfile,
		),
		clear: method(obj({ thing: BotProfileId }), nul()),
	},
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(BotProfileStore, (_params, self) => {
		const profiles = self.table(Profiles);
		return {
			profiles: self.queries(
				profiles,
				{
					map: ({ thing, shape, color, expression, role, pinned }) => ({
						thing,
						shape,
						color,
						expression,
						role,
						pinned,
					}),
					reads: ["thing", "shape", "color", "expression", "role", "pinned"],
				},
				{
					one: ({ thing }: { thing: BotProfileId }) => query(Profiles).where((row) => eq(row.thing, thing)),
				},
			),
			put: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(profiles, row);
					return null;
				}, ctx),
			patch: ({ thing, shape, color, expression, role, pinned }, ctx) =>
				self.tx(async (tx) => {
					const existing = await tx.get(profiles, { thing });
					if (existing === undefined) throw invalid("args", `work.bots: profile ${thing} not found`);
					const next: StoredBotProfile = {
						thing,
						shape: shape ?? existing.shape,
						color: color ?? existing.color,
						expression: expression ?? existing.expression,
						role: role ?? existing.role,
						pinned: pinned ?? existing.pinned,
					};
					tx.put(profiles, next);
					return next;
				}, ctx),
			clear: ({ thing }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(profiles, { thing });
					return null;
				}, ctx),
		};
	});
}
