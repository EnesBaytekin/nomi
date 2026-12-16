/** Password input for the CLI. Prompts go to stderr so stdout stays clean. Passwords never come from argv. */

function readAllStdin(input: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    input.on("data", (c: Buffer | string) => chunks.push(Buffer.from(c)));
    input.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    input.on("error", reject);
  });
}

/** Non-TTY: first line is the password; an optional second line must repeat it. */
export async function readPasswordFromStream(input: NodeJS.ReadableStream): Promise<string> {
  const lines = (await readAllStdin(input)).split(/\r?\n/);
  const password = lines[0] ?? "";
  const confirm = lines[1];
  if (confirm !== undefined && confirm !== "" && confirm !== password) throw new Error("Passwords do not match.");
  if (password === "") throw new Error("No password received on stdin.");
  return password;
}

function promptHidden(label: string, input: NodeJS.ReadStream, output: NodeJS.WritableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    output.write(label);
    let value = "";
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");
    const finish = (fn: () => void) => {
      input.setRawMode(false);
      input.pause();
      input.off("data", onData);
      output.write("\n");
      fn();
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") return finish(() => resolve(value));
        if (ch === "\u0003") return finish(() => reject(new Error("Cancelled.")));
        if (ch === "\u0004" && value === "") return finish(() => reject(new Error("Cancelled.")));
        if (ch === "\u007f" || ch === "\b") value = [...value].slice(0, -1).join("");
        else if (ch >= " ") value += ch;
      }
    };
    input.on("data", onData);
  });
}

/** TTY: prompts twice without echo. Otherwise reads stdin. */
export async function readNewPassword(
  input: NodeJS.ReadStream = process.stdin,
  output: NodeJS.WritableStream = process.stderr,
): Promise<string> {
  if (!input.isTTY) return readPasswordFromStream(input);
  const first = await promptHidden("New password: ", input, output);
  const second = await promptHidden("Repeat password: ", input, output);
  if (first !== second) throw new Error("Passwords do not match.");
  return first;
}
