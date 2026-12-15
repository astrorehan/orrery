// Install dependencies on first run, so a clean clone needs one command.
import { existsSync } from "node:fs";
import { execSync } from "node:child_process";

if (!existsSync(new URL("../node_modules/@stellar/stellar-sdk", import.meta.url))) {
  console.log("first run: installing dependencies…");
  execSync("npm install --no-audit --no-fund", { stdio: "inherit", cwd: new URL("..", import.meta.url) });
}
