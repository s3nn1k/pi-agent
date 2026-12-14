import { existsSync } from "node:fs";
import { join } from "node:path";
import { SCRIPTS_DIR } from "./common.ts";

export const ENV_FILE = join(SCRIPTS_DIR, ".env");

if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
