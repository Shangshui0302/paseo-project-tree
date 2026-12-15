import type { PluginServerContext } from "@getpaseo/plugin/server";
import { listSubdirectories, registerProject } from "./server/projects";
import { listSubdirectoriesRpc, registerProjectRpc } from "./shared/rpc";
import { treeConfigSettings } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(treeConfigSettings);
  server.handle(listSubdirectoriesRpc, listSubdirectories);
  server.handle(registerProjectRpc, registerProject);

  return () => {};
}
