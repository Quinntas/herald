/** Runs the API with reload on save and the web app with hot updates. */
const env = { ...process.env, HERALD_DEV: "1" };
const run = (cmd: string[]) =>
  Bun.spawn(cmd, { env, stdout: "inherit", stderr: "inherit", stdin: "inherit" });
const children = [
  run(["bun", "--watch", "src/server/main.ts"]),
  run(["bun", "--bun", "vite", "--port", "4630", "--strictPort"]),
];
const stopAll = () => {
  for (const child of children) child.kill();
};
process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);
await Promise.race(children.map((child) => child.exited));
stopAll();

export {};
