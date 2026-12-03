import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev only: `next dev -H 0.0.0.0` treats http://127.0.0.1:3000 as a foreign
  // origin and refuses to serve the client chunks, so nothing hydrates.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
};

export default nextConfig;
