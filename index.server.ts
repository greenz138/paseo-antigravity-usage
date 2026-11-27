import type { PluginServerContext } from "@getpaseo/plugin/server";
import { antigravityUsageSource } from "./server/antigravity-usage";

export default function contribute(server: PluginServerContext) {
  server.registerUsageSource(antigravityUsageSource);
  return () => {};
}
