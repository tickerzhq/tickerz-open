import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Whether this file is the command that was run, also through a link or without its .ts. */
export const ran = (url: string): boolean => [process.argv[1], `${process.argv[1]}.ts`].some((p) => p !== undefined && existsSync(p) && realpathSync(p) === realpathSync(fileURLToPath(url)));
