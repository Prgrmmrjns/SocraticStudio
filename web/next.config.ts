import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  async rewrites() {
    const apiPort =
      process.env.SOCRATIC_API_PORT || process.env.HOME_API_PORT || "8769";
    return [
      {
        source: "/api/studio/:path*",
        destination: `http://127.0.0.1:${apiPort}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
