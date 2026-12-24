import { fileURLToPath } from "url";
import path from "path";

export function isEntryPoint(moduleUrl: string): boolean {
  try {
    if (!process.argv[1]) return false;
    const callerFile = path.resolve(fileURLToPath(moduleUrl));
    const entryFile = path.resolve(process.argv[1]);
    return callerFile === entryFile;
  } catch {
    return false;
  }
}
