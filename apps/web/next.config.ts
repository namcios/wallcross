import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@wallcross/core'],
  turbopack: {},
  webpack: (config) => {
    config.resolve.extensionAlias = {
      '.js': ['.ts', '.tsx', '.js'],
      '.mjs': ['.mts', '.mjs'],
      '.cjs': ['.cts', '.cjs'],
    };
    return config;
  },
};

export default nextConfig;
