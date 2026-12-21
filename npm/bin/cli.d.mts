export const HELP: string;
export interface Context {
  pkgRoot: string;
  version: string;
  nodeVersion: string;
  execPath: string;
  userHome?: string;
}
export type Plan =
  | { kind: "text"; text: string }
  | { kind: "error"; code: number; message: string }
  | {
      kind: "run";
      needs: string[];
      folders: string[];
      command: string;
      args: string[];
      cwd: string;
      env: Record<string, string | undefined>;
      note?: string;
    };
export function homeFolder(env: Record<string, string | undefined>, userHome?: string): string;
export function serverEnv(env: Record<string, string | undefined>, ctx: Context): Record<string, string | undefined>;
export function plan(argv: string[], env: Record<string, string | undefined>, ctx: Context): Plan;
