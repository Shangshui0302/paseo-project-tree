import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  deleteProject,
  listSubdirectories,
  registerProject,
  renameProject,
} from "./server/projects";
import {
  deleteProjectRpc,
  listSubdirectoriesRpc,
  registerProjectRpc,
  renameProjectRpc,
} from "./shared/rpc";
import { treeConfigSettings } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  server.registerSettings(treeConfigSettings);
  server.handle(listSubdirectoriesRpc, listSubdirectories);
  server.handle(registerProjectRpc, registerProject);
  server.handle(deleteProjectRpc, deleteProject);
  server.handle(renameProjectRpc, renameProject);

  return () => {};
}
