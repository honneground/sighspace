import { copyFile, mkdir } from "node:fs/promises";

const destination = new URL("../public/sighspace/silero-assets/", import.meta.url);
const assets = {
  "@ricky0123/vad-web": ["silero_vad_v5.onnx", "vad.worklet.bundle.min.js"],
  "onnxruntime-web": [
    "ort.wasm.min.mjs",
    "ort-wasm-simd-threaded.mjs",
    "ort-wasm-simd-threaded.wasm",
  ],
};

await mkdir(destination, { recursive: true });
for (const [pkg, files] of Object.entries(assets)) {
  const source = new URL(`../node_modules/${pkg}/dist/`, import.meta.url);
  await Promise.all(
    files.map((file) => copyFile(new URL(file, source), new URL(file, destination))),
  );
}
