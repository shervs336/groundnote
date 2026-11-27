import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // ONNX Runtime ships native binaries; keep it out of the bundle and trace the index files.
  serverExternalPackages: ["@huggingface/transformers", "onnxruntime-node"],
  outputFileTracingIncludes: { "/api/ask": ["./data/chunks.json", "./data/vectors.bin"] },
  // Vercel runs linux-x64: leave out the other platforms' ONNX binaries (about 240 MB) and the
  // browser build, keeping the function well under the 250 MB limit.
  outputFileTracingExcludes: {
    "/api/ask": [
      "node_modules/onnxruntime-node/bin/napi-v6/darwin/**",
      "node_modules/onnxruntime-node/bin/napi-v6/win32/**",
      "node_modules/onnxruntime-node/bin/napi-v6/linux/arm64/**",
      "node_modules/onnxruntime-web/**",
      "node_modules/@huggingface/transformers/dist/*.web*",
      "node_modules/@huggingface/transformers/dist/transformers.js",
      "node_modules/@huggingface/transformers/dist/transformers.min.js",
      "node_modules/@huggingface/transformers/dist/ort-wasm*",
    ],
  },
  turbopack: {
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
