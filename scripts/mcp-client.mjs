import { spawn } from "node:child_process";
import readline from "node:readline";

/**
 * Minimal stdio JSON-RPC 2.0 client for @knolo/mcp.
 */
export class McpStdioClient {
  constructor(command, args) {
    this.child = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.nextId = 1;
    this.pending = new Map();
    this.stderr = "";

    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk) => {
      this.stderr += chunk;
    });

    const rl = readline.createInterface({ input: this.child.stdout });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (msg && Object.prototype.hasOwnProperty.call(msg, "id")) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(`MCP error: ${JSON.stringify(msg.error)}`));
          } else {
            entry.resolve(msg.result);
          }
        }
      }
    });

    this.child.on("exit", (code) => {
      for (const [, entry] of this.pending) {
        entry.reject(
          new Error(`MCP server exited early (code=${code}): ${this.stderr}`),
        );
      }
      this.pending.clear();
    });
  }

  request(method, params = {}) {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.stdin.write(`${payload}\n`);
    });
  }

  notify(method, params = {}) {
    const payload = JSON.stringify({ jsonrpc: "2.0", method, params });
    this.child.stdin.write(`${payload}\n`);
  }

  async initialize() {
    const res = await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "knolo-second-look", version: "1.0.0" },
    });
    this.notify("notifications/initialized", {});
    return res;
  }

  async callTool(name, args = {}) {
    const res = await this.request("tools/call", {
      name,
      arguments: args,
    });
    if (res?.isError) {
      throw new Error(`Tool ${name} failed: ${JSON.stringify(res)}`);
    }
    const textPart = Array.isArray(res?.content)
      ? res.content.find((item) => item.type === "text")
      : null;
    if (!textPart) {
      throw new Error(`Tool ${name} returned no text content`);
    }
    return JSON.parse(textPart.text);
  }

  async close() {
    if (this.child.killed) return;
    this.child.stdin.end();
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.child.kill("SIGKILL");
        resolve();
      }, 2000);
      this.child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
