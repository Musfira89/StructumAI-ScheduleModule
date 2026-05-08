import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || "",
  turbopack: {
    root: process.cwd(),
  },
  // pdfkit reads its bundled Type 1 fonts (Helvetica, Times, Courier)
  // from disk at runtime via Node's `fs`. Letting Next.js's bundler
  // try to trace those reads breaks them — declaring it as an external
  // package keeps it as a regular `require` resolved against
  // node_modules at runtime, which is what pdfkit expects.
  serverExternalPackages: ["pdfkit"],
};

export default nextConfig;
