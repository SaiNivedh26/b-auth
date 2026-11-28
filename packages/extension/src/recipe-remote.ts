/**
 * Where stored recipes live beyond this browser: the paired local server's shared store (self-hosted), or this
 * user's own store in the B-Auth service (hosted, set by the background worker). Messages carry only host, path
 * template, fingerprint and layout rules: never page values.
 */
import type { ClientMsg, ServerMsg } from "@bauth/shared";
import { bridge } from "./bridge";

type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never;
export type RecipeMsg = DistributiveOmit<Extract<ClientMsg, { type: "recipe_get" | "recipe_put" | "recipe_stale" }>, "id">;
export type RecipeReply = Extract<ServerMsg, { type: "recipe_result" }>;
export type RecipeRpc = (m: RecipeMsg) => Promise<RecipeReply>;

let hosted: RecipeRpc | null = null;
export function setHostedRecipes(f: RecipeRpc | null) { hosted = f; }

/** The recipe store to use right now, or null when there is none (unpaired and not signed in). */
export function recipeRemote(): RecipeRpc | null {
  if (hosted) return hosted;
  return bridge.state === "paired" ? (m) => bridge.recipeRpc(m) : null;
}
